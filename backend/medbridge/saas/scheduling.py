"""M10 Phase 3 scheduling integrations scaffold: Join consultation, optional Google Calendar + Meet sync for
doctors (flag SAAS_FLAG_GOOGLE_CALENDAR, OFF by default), neutral booking/change/cancel emails (only with
an email sender), and the list of what "Delete my data" keeps (O3).

* GET /api/v2/appointments/{id}/join: the appointment's video provider (native | google_meet | jitsi),
  when the Join button opens (10 minutes before the start) and closes (the end), and the join link only
  while it is open, to the patient, a family member with the join_consult scope, or the appointment's
  doctor (with two-step sign-in). Everyone else: 404.
* Google Calendar: a doctor connects their own Google account (scopes calendar.freebusy +
  calendar.app.created only; integrations/gcal.py). Busy times hide slots; a video booking writes a neutral
  event with a Meet link into the MedBridge calendar on the doctor's account; a cancel removes it. The
  patient is never an attendee and Google sends nothing (sendUpdates=none). A Google failure never fails a
  booking: MedBridge is the system of record and the consultation falls back to native.
* With every flag off nothing here changes a booking: no calendar call, no email, no video column write.
"""

from __future__ import annotations

import logging
import secrets
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta, timezone

import httpx
from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from . import fieldcrypt, secretbox
from .auth import AuthError
from .db import tx
from .flags import Flags
from .integrations import gcal
from .links import page_for_roles
from .mailer import APPOINTMENT_KINDS, EmailUnavailable, Mailer
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.scheduling")
JOIN_OPENS_BEFORE_S = 600
IST = timezone(timedelta(hours=5, minutes=30), "IST")
JOINABLE = ("confirmed", "checked_in", "in_progress")

# What "Delete my data" cannot remove at once, and why (DATA-DELETION-POLICY, M9 WP-D). Shown before the
# person decides; counts for this person come from GET /api/v2/patient/data-rights.
DELETION_EXCEPTIONS = [
    {
        "key": "clinic_kept_records",
        "title": "Records a clinic must keep",
        "detail": "A visit note or prescription a doctor signed, if the clinic marked it as required to keep and set a keeping period. It is deleted when that period ends. Everything else a doctor wrote is deleted with you.",
        "applies_to": ["erase_person", "erase_all", "close_account"],
    },
    {
        "key": "report_attached_to_visit",
        "title": "A report a doctor attached to a visit",
        "detail": "Deleting only your reports leaves a report that a doctor attached to a visit with that visit. Deleting the whole person removes it too.",
        "applies_to": ["erase_items"],
    },
    {
        "key": "prescription_medicines",
        "title": "Medicines from a prescription",
        "detail": "Deleting only your medicine list keeps the medicines that are part of a doctor's prescription. Deleting the whole person removes them too.",
        "applies_to": ["erase_items"],
    },
    {
        "key": "doctor_readings",
        "title": "Readings a doctor took at a visit",
        "detail": "Deleting only your readings keeps the ones a doctor recorded at a visit. Deleting the whole person removes them too.",
        "applies_to": ["erase_items"],
    },
    {
        "key": "legal_hold",
        "title": "Files under a legal hold",
        "detail": "A file under a legal hold is not touched until the hold ends. You are told if this applies.",
        "applies_to": ["erase_items", "erase_person", "erase_all", "close_account"],
    },
    {
        "key": "activity_log",
        "title": "The activity log",
        "detail": "The security log keeps who did what and when (no health details), so access to your records can always be checked.",
        "applies_to": ["erase_items", "erase_person", "erase_all", "close_account"],
    },
    {
        "key": "backups",
        "title": "Encrypted backups",
        "detail": "Backups expire on their own schedule. A restored backup can never bring deleted data back: every deletion is replayed first.",
        "applies_to": ["erase_items", "erase_person", "erase_all", "close_account"],
    },
]
DELETION_NOTE = "Everything else is deleted at once. How long a clinic keeps a record is the clinic's own setting. This page does not give legal advice."


class CallbackIn(BaseModel):
    code: str = Field(max_length=512)
    state: str = Field(max_length=100)


class VideoLinkIn(BaseModel):
    url: str = Field(min_length=12, max_length=500)


# Hosts a doctor's own room link may use (SAAS_VIDEO_FALLBACK=doctor_link). Services the doctor already has
# at no cost to MedBridge. The public meet.jit.si / 8x8.vc service stays refused (M6 privacy decision);
# a self-hosted Jitsi is the SAAS_VIDEO_ADAPTER=jitsi_self_hosted path instead.
VIDEO_LINK_HOSTS = ("meet.google.com", "zoom.us", "teams.microsoft.com", "teams.live.com", "whereby.com")


def video_link_host(url: str) -> str | None:
    """The host of an acceptable room link, else None: https, no user:password, no fragment, no port,
    a host that is one of VIDEO_LINK_HOSTS or its sub-domain, and printable ASCII only."""
    from urllib.parse import urlsplit

    u = url.strip()
    if not u.isascii() or any(ch.isspace() or ord(ch) < 33 for ch in u) or len(u) > 500:
        return None
    try:
        p = urlsplit(u)
        port = p.port
    except ValueError:
        return None
    host = (p.hostname or "").lower()
    if p.scheme != "https" or p.username or p.password or port or p.fragment or not p.path.strip("/"):
        return None
    if not any(host == h or host.endswith("." + h) for h in VIDEO_LINK_HOSTS):
        return None
    return host


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    provider: object
    mailer: Mailer
    context: Callable
    require_mfa: Callable


def _when(starts_at) -> str:
    d = starts_at if isinstance(starts_at, datetime) else datetime.fromisoformat(str(starts_at))
    return d.astimezone(IST).strftime("%d %b %Y, %H:%M IST")


class Scheduling:
    """Hooks the patient routes call after a booking, a cancel and a rebook (never raise)."""

    def __init__(self, h: Helpers, app: FastAPI):
        self.h, self.app = h, app
        f = h.flags
        transport = None
        if f.google_calendar and f.gcal_adapter == "fake":
            from .integrations.gcal_fake import FakeGoogle

            app.state.gcal_fake = FakeGoogle()
            transport = app.state.gcal_fake.transport()
        self.cal = gcal.GoogleCalendarHttp(f.google_client_id, f.gcal_redirect_uri, transport) if f.google_calendar else None

    # -- calendar connection of a doctor --
    def connection(self, user_id: str) -> dict | None:
        if not self.cal:
            return None
        with tx("mb_auth") as cur:
            cur.execute("SELECT * FROM mb_auth.gcal_connections WHERE user_id = %s", (user_id,))
            return cur.fetchone()

    def token_for(self, conn: dict) -> str:
        if conn.get("needs_reconnect_at"):
            # Google already refused this grant: no more calls with it until the doctor connects again
            raise gcal.CalendarError("needs_reconnect")
        rt = secretbox.open_(self.h.s, bytes(conn["refresh_token_enc"]), "gcal:" + str(conn["user_id"]))
        try:
            return self.cal.access_token(rt)
        except gcal.CalendarError as e:
            if e.reason == "token_revoked":
                self.mark_reconnect(str(conn["user_id"]))
            raise

    def mark_reconnect(self, user_id: str) -> None:
        """Token refresh refused (invalid_grant): the connection needs the doctor to reconnect. Audited once."""
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.gcal_connections SET needs_reconnect_at = now() WHERE user_id = %s AND needs_reconnect_at IS NULL RETURNING user_id", (user_id,))
            if cur.fetchone():
                self.h.provider._audit(cur, "gcal.needs_reconnect", user_id, "denied", {"reason": "token_revoked"})
        log.warning("calendar connection needs reconnect (Google refused the refresh token)")

    def busy(self, doctor_user_id: str, start: datetime, end: datetime) -> list[tuple[datetime, datetime]]:
        conn = self.connection(doctor_user_id)
        if not conn:
            return []
        try:
            raw = self.cal.freebusy(self.token_for(conn), start, end)
            return [(datetime.fromisoformat(a.replace("Z", "+00:00")), datetime.fromisoformat(b.replace("Z", "+00:00"))) for a, b in raw]
        except (gcal.CalendarError, ValueError, KeyError) as e:
            log.warning("free/busy unavailable: %s", getattr(e, "reason", e.__class__.__name__))
            return []  # MedBridge is the system of record: a Google outage does not close booking

    def filter_slots(self, doctor_id: str, items: list[dict]) -> list[dict]:
        if not self.cal or not items:
            return items
        with tx("mb_auth") as cur:
            cur.execute("SELECT mb.doctor_user_of(%s) AS u", (doctor_id,))
            u = cur.fetchone()["u"]
        if not u:
            return items
        times = [(datetime.fromisoformat(str(i["starts_at"])), datetime.fromisoformat(str(i["ends_at"]))) for i in items]
        b = self.busy(str(u), min(t[0] for t in times), max(t[1] for t in times))
        return [i for i, (s0, e0) in zip(items, times, strict=True) if not any(s0 < be and bs < e0 for bs, be in b)]

    def slot_is_busy(self, slot_id: str) -> bool:
        if not self.cal:
            return False
        try:
            slot_id = str(uuid.UUID(slot_id))
        except ValueError:
            return False  # pt_book refuses it
        with tx("mb_auth") as cur:
            cur.execute("SELECT mb.slot_sync_facts(%s) AS f", (slot_id,))
            f = cur.fetchone()["f"]
        if not f:
            return False
        s0, e0 = datetime.fromisoformat(str(f["starts_at"])), datetime.fromisoformat(str(f["ends_at"]))
        return any(s0 < be and bs < e0 for bs, be in self.busy(str(f["doctor_user_id"]), s0, e0))

    # -- video link for one appointment --
    def _facts(self, aid: str) -> dict | None:
        with tx("mb_auth") as cur:
            cur.execute("SELECT mb.appt_sync_facts(%s) AS f", (aid,))
            return cur.fetchone()["f"]

    def _set_video(self, aid: str, patient_id: str, provider: str | None, url: str | None) -> None:
        ref = fieldcrypt.seal(self.h.s, "appointments.video_ref_enc", patient_id, url) if url else None
        with tx("mb_auth") as cur:
            cur.execute("SELECT mb.appt_video_set(%s, %s, %s)", (aid, provider, ref))

    def _jitsi(self):
        from .integrations import make, selected

        if selected("video", self.h.s.env) != "jitsi_self_hosted":
            return None
        return make("video", self.h.s.env)

    def doctor_link(self, doctor_user_id: str) -> str | None:
        """The doctor's own saved room link (SAAS_VIDEO_FALLBACK=doctor_link, 0041), opened from its seal."""
        if self.h.flags.video_fallback != "doctor_link":
            return None
        with tx("mb_auth") as cur:
            cur.execute("SELECT link_enc FROM mb_auth.doctor_video_links WHERE user_id = %s", (doctor_user_id,))
            row = cur.fetchone()
        return secretbox.open_(self.h.s, bytes(row["link_enc"]), "vlink:" + doctor_user_id) if row else None

    def sync_video(self, aid: str) -> None:
        """Calendar event for every booked appointment of a connected doctor (in person: a plain event; video:
        with a Meet request when SAAS_FLAG_GOOGLE_MEET is on), then the video link of a video visit:
        Meet, else the self-hosted Jitsi room, else the doctor's own room link ($0 fallback), else native."""
        f = self._facts(aid)
        if not f or f["status"] not in ("pending_payment",) + JOINABLE:
            return
        video = f["mode"] == "video"
        want_meet = video and self.h.flags.google_meet
        conn = self.connection(str(f["doctor_user_id"]))
        if conn:
            try:
                token = self.token_for(conn)
                cal_id = self.cal.ensure_calendar(token, conn["calendar_id"])
                if cal_id != conn["calendar_id"]:
                    with tx("mb_auth") as cur:
                        cur.execute("UPDATE mb_auth.gcal_connections SET calendar_id = %s WHERE user_id = %s", (cal_id, conn["user_id"]))
                ev = gcal.NeutralEvent(
                    aid, datetime.fromisoformat(str(f["starts_at"])), datetime.fromisoformat(str(f["ends_at"])), f"{self.h.flags.app_base_url}/doctor.html", want_meet
                )
                res = self.cal.upsert_event(token, cal_id, ev)
                status = res["status"] if want_meet else "ready"
                with tx("mb_auth") as cur:
                    cur.execute(
                        "INSERT INTO mb_auth.gcal_events (appointment_id, doctor_user_id, event_id, status) VALUES (%s, %s, %s, %s)"
                        " ON CONFLICT (appointment_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()",
                        (aid, f["doctor_user_id"], gcal.event_id_for(aid), status),
                    )
                if want_meet and res["url"]:
                    self._set_video(aid, str(f["patient_id"]), "google_meet", res["url"])
                    return
                if want_meet and res["status"] == "pending":
                    self._set_video(aid, str(f["patient_id"]), "google_meet", None)  # Google is still making it
                    return
            except gcal.CalendarError as e:
                log.warning("calendar sync failed: %s", e.reason)
        if not video:
            return
        jitsi = self._jitsi()
        if jitsi:
            room = jitsi.create_room(aid)
            self._set_video(aid, str(f["patient_id"]), "jitsi", room.url)
            return
        link = self.doctor_link(str(f["doctor_user_id"]))
        if link:
            self._set_video(aid, str(f["patient_id"]), "doctor_link", link)
        elif conn:
            self._set_video(aid, str(f["patient_id"]), "native", None)

    # -- the doctor's Google grant: ended on disconnect, account close and Delete all my personal data --
    def google_grant(self, user_id: str) -> str | None:
        """The stored Calendar refresh token of this account, opened from its seal; None when there is none,
        "" when the seal cannot be opened (it is still deleted). Read before an account closes, because the
        close trigger (0029/0041) deletes the row and a database trigger cannot call Google."""
        with tx("mb_auth") as cur:
            cur.execute("SELECT refresh_token_enc FROM mb_auth.gcal_connections WHERE user_id = %s", (user_id,))
            row = cur.fetchone()
        if not row:
            return None
        try:
            return secretbox.open_(self.h.s, bytes(row["refresh_token_enc"]), "gcal:" + user_id)
        except Exception:  # noqa: BLE001 - an unreadable seal is deleted all the same
            return ""

    def end_google_grant(self, user_id: str, token: str | None, why: str) -> str:
        """Best effort: ask Google to revoke the grant (RFC 7009), then delete the stored refresh token of this
        account whatever Google answered (a pending connect state holds no token and expires in 10 minutes).
        Logged and audited with the outcome only, never the token."""
        if token is None:
            outcome = "none"
        elif not token:
            outcome = "seal_unreadable"
        elif not self.cal:
            outcome = "revoke_skipped_calendar_off"  # with the switch off MedBridge calls nothing at Google
        else:
            try:
                self.cal.revoke(token)
                outcome = "revoked"
            except gcal.CalendarError as e:
                outcome = e.reason
            except httpx.HTTPError as e:
                outcome = "revoke_unreachable_" + e.__class__.__name__
        with tx("mb_auth") as cur:  # its own transaction: nothing after it can keep the token
            cur.execute("DELETE FROM mb_auth.gcal_connections WHERE user_id = %s", (user_id,))
        if outcome != "none":
            with tx("mb_auth") as cur:
                self.h.provider._audit(cur, "gcal.revoke", user_id, "success" if outcome == "revoked" else "error", {"on": why, "result": outcome})
            log.info("google calendar grant ended on %s: %s", why, outcome)
        return outcome

    def cancel_video(self, aid: str) -> None:
        with tx("mb_auth") as cur:
            cur.execute("SELECT * FROM mb_auth.gcal_events WHERE appointment_id = %s", (aid,))
            ev = cur.fetchone()
        if not ev or ev["status"] == "cancelled":
            return
        conn = self.connection(str(ev["doctor_user_id"]))
        if conn and conn["calendar_id"]:
            try:
                self.cal.cancel_event(self.token_for(conn), conn["calendar_id"], aid)
            except gcal.CalendarError as e:
                log.warning("calendar cancel failed: %s", e.reason)
                return
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.gcal_events SET status = 'cancelled', updated_at = now() WHERE appointment_id = %s", (aid,))

    def notice(self, email: str, kind: str, starts_at, aid: str, page: str = "patient.html") -> None:
        # page: the workspace page of the person who booked (patient.html, family.html, or admin.html for the
        # clinic's front desk), never the site root (the frozen v1.1.1 app on production)
        m = self.h.mailer
        if not m.enabled or not email or not m.accepts(email):
            return
        try:
            m.send(email, "appointment_update", {"kind": APPOINTMENT_KINDS[kind], "when": _when(starts_at), "link": f"{self.h.flags.app_base_url}/{page}"}, "notice")
        except EmailUnavailable as e:
            log.info("appointment notice not sent: %s", e.code)  # in-app notices and the calendar file stay

    def _safe(self, fn, *a) -> None:
        try:
            fn(*a)
        except Exception as e:  # noqa: BLE001 - an integration never fails a booking
            log.warning("scheduling hook failed: %s", e.__class__.__name__)

    def booked(self, c, appt: dict) -> None:
        if not isinstance(appt, dict) or appt.get("replayed") or not appt.get("id"):
            return
        if self._video_work():
            self._safe(self.sync_video, str(appt["id"]))
        self._safe(self.notice, c.p.email, "booked", appt["starts_at"], str(appt["id"]), page_for_roles(c.roles, c.mfa_required))

    def cancelled(self, c, appt: dict) -> None:
        if not isinstance(appt, dict) or not appt.get("id"):
            return
        if self.cal:
            self._safe(self.cancel_video, str(appt["id"]))
        if self.h.mailer.enabled:
            f = self._facts(str(appt["id"])) or {}
            if f.get("starts_at"):
                self._safe(self.notice, c.p.email, "cancelled", f["starts_at"], str(appt["id"]), page_for_roles(c.roles, c.mfa_required))

    def rebooked(self, c, old_id: str, appt: dict) -> None:
        if not isinstance(appt, dict) or appt.get("replayed") or not appt.get("id"):
            return
        if self.cal:
            self._safe(self.cancel_video, old_id)
        if self._video_work():
            self._safe(self.sync_video, str(appt["id"]))
        self._safe(self.notice, c.p.email, "changed", appt["starts_at"], str(appt["id"]), page_for_roles(c.roles, c.mfa_required))

    def _video_work(self) -> bool:
        return bool(self.cal) or self._jitsi_selected() or self.h.flags.video_fallback == "doctor_link"

    def _jitsi_selected(self) -> bool:
        from .integrations import selected

        return selected("video", self.h.s.env) == "jitsi_self_hosted"


def register(app: FastAPI, h: Helpers) -> Scheduling:  # noqa: C901 - one place for the M10 scheduling routes
    S, P = h.s, h.provider
    sched = Scheduling(h, app)
    app.state.scheduling = sched

    def fail(code: str, status: int, message: str = "") -> AuthError:
        return AuthError(code, status, message or code)

    @app.get("/api/v2/patient/data-rights/exceptions")
    def deletion_exceptions(c=Depends(h.context)):
        """O3: what a delete cannot remove at once, and why (static policy; the counts are in /data-rights)."""
        return {"immediate": True, "exceptions": DELETION_EXCEPTIONS, "note": DELETION_NOTE}

    @app.get("/api/v2/appointments/{aid}/join")
    def join(aid: str, c=Depends(h.context)):
        try:
            aid = str(uuid.UUID(aid))
        except ValueError:
            raise fail("not_found", 404) from None
        with tx("mb_app", c.db()) as cur:
            # the caller's own context: RLS decides whether the appointment row is visible at all
            cur.execute(
                "SELECT a.id, a.patient_id, a.mode::text AS mode, a.status::text AS status, a.video_provider, a.video_ref_enc,"
                " is_owner(a.patient_id) AS own,"
                " EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = a.patient_id AND f.member_user_id = ctx_user() AND f.status = 'active' AND 'join_consult' = ANY (f.scopes)) AS fam,"
                " EXISTS (SELECT 1 FROM doctors d WHERE d.id = a.doctor_id AND d.user_id = ctx_user() AND d.tenant_id = ctx_tenant()) AS doc"
                " FROM appointments a WHERE a.id = %s",
                (aid,),
            )
            a = cur.fetchone()
        if not a or not (a["own"] or a["fam"] or a["doc"]):
            raise fail("not_found", 404)
        f = sched._facts(aid)  # start and end of the slot (no names, no reason)
        a["starts_at"], a["ends_at"] = datetime.fromisoformat(str(f["starts_at"])), datetime.fromisoformat(str(f["ends_at"]))
        if a["doc"] and not (a["own"] or a["fam"]):
            h.require_mfa(c)
        now = time.time()
        opens, closes = a["starts_at"].timestamp() - JOIN_OPENS_BEFORE_S, a["ends_at"].timestamp()
        open_now = a["mode"] == "video" and a["status"] in JOINABLE and opens <= now <= closes
        # M10 final (legacy audit): a link an older build stored unreadable gives no link, never a 500
        url = (
            (fieldcrypt.open_lenient(S, "appointments.video_ref_enc", str(a["patient_id"]), a["video_ref_enc"], "appointment", aid)[0] or None)
            if (open_now and a["video_ref_enc"])
            else None
        )
        with tx("mb_auth") as cur:
            P._audit(cur, "appointment.join_view", c.p.user_id, details={"appointment": aid, "open": open_now, "link": bool(url)})
        return {
            "appointment_id": aid,
            "mode": a["mode"],
            "provider": a["video_provider"] or "native",
            "opens_at": datetime.fromtimestamp(opens, tz=UTC).isoformat(),
            "closes_at": a["ends_at"].isoformat(),
            "can_join_now": bool(open_now and url),
            "join_url": url,
            "link_status": "ready" if a["video_ref_enc"] else ("none" if a["video_provider"] in (None, "native") else "pending"),
        }

    # -------------------------------------------------- Google Calendar (GOOGLE_CALENDAR)
    def when(deco):
        """Calendar routes exist only while SAAS_FLAG_GOOGLE_CALENDAR is on."""
        return deco if sched.cal else (lambda fn: fn)

    def doctor(c) -> str:
        if not sched.cal:
            raise fail("not_found", 404)
        if "doctor" not in c.roles:
            raise fail("forbidden", 403, "Only a doctor can connect a calendar.")
        h.require_mfa(c)
        return c.p.user_id

    @when(app.get("/api/v2/integrations/google-calendar"))
    def gcal_status(c=Depends(h.context)):
        uid = doctor(c)
        conn = sched.connection(uid)
        return {
            "connected": bool(conn),
            "scopes": list(conn["scopes"]) if conn else [],
            "requested_scopes": list(gcal.SCOPES),
            "calendar_ready": bool(conn and conn["calendar_id"] and not conn["needs_reconnect_at"]),
            # Google refused the stored grant: the doctor sees "Reconnect Google Calendar"
            "needs_reconnect": bool(conn and conn["needs_reconnect_at"]),
        }

    @when(app.post("/api/v2/integrations/google-calendar/connect"))
    def gcal_connect(c=Depends(h.context)):
        uid = doctor(c)
        state = secrets.token_urlsafe(24)
        verifier, challenge = gcal.pkce_pair()
        from .accounts import sha

        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb_auth.gcal_states (state_hash, user_id, verifier_enc, expires_at) VALUES (%s, %s, %s, now() + interval '10 minutes')",
                (sha(state), uid, secretbox.seal(S, verifier, "gcal-state:" + uid)),
            )
            P._audit(cur, "gcal.connect.start", uid)
        return {"auth_url": sched.cal.auth_url(state, challenge), "scopes": list(gcal.SCOPES)}

    @when(app.post("/api/v2/integrations/google-calendar/callback"))
    def gcal_callback(body: CallbackIn, c=Depends(h.context)):
        uid = doctor(c)
        from .accounts import sha

        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.gcal_states SET used_at = now() WHERE state_hash = %s AND user_id = %s AND used_at IS NULL AND expires_at > now() RETURNING verifier_enc",
                (sha(body.state), uid),
            )
            st = cur.fetchone()
            if not st:
                P._audit(cur, "gcal.connect", uid, "denied", {"reason": "state"})
                raise fail("state_invalid", 400, "Please start connecting again.")
        verifier = secretbox.open_(S, bytes(st["verifier_enc"]), "gcal-state:" + uid)
        try:
            tok = sched.cal.exchange(body.code, verifier)
            cal_id = sched.cal.ensure_calendar(sched.cal.access_token(tok["refresh_token"]), None)
        except gcal.CalendarError as e:
            with tx("mb_auth") as cur:
                P._audit(cur, "gcal.connect", uid, "denied", {"reason": e.reason})
            raise fail("connect_failed", 400, "Google did not connect. Please try again.") from None
        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb_auth.gcal_connections (user_id, refresh_token_enc, calendar_id, scopes) VALUES (%s, %s, %s, %s)"
                " ON CONFLICT (user_id) DO UPDATE SET refresh_token_enc = EXCLUDED.refresh_token_enc, calendar_id = EXCLUDED.calendar_id, scopes = EXCLUDED.scopes, connected_at = now(), needs_reconnect_at = NULL",
                (uid, secretbox.seal(S, tok["refresh_token"], "gcal:" + uid), cal_id, tok["scopes"]),
            )
            P._audit(cur, "gcal.connect", uid, details={"scopes": tok["scopes"]})
        return {"connected": True, "scopes": tok["scopes"]}

    @when(app.post("/api/v2/integrations/google-calendar/disconnect"))
    def gcal_disconnect(c=Depends(h.context)):
        uid = doctor(c)
        sched.end_google_grant(uid, sched.google_grant(uid), "disconnect")  # the token is purged either way
        with tx("mb_auth") as cur:
            P._audit(cur, "gcal.disconnect", uid)
        return {"connected": False}

    # -------------------------------------------------- the doctor's own room link (SAAS_VIDEO_FALLBACK=doctor_link)
    fallback_on = h.flags.video_fallback == "doctor_link"

    def any_doctor(c) -> str:
        if not fallback_on:
            raise fail("not_found", 404)
        if "doctor" not in c.roles:
            raise fail("forbidden", 403, "Only a doctor can save a video room link.")
        h.require_mfa(c)
        return c.p.user_id

    def fallback_route(deco):
        return deco if fallback_on else (lambda fn: fn)

    @fallback_route(app.get("/api/v2/doctor/video-link"))
    def video_link_status(c=Depends(h.context)):
        uid = any_doctor(c)
        with tx("mb_auth") as cur:
            cur.execute("SELECT host, updated_at FROM mb_auth.doctor_video_links WHERE user_id = %s", (uid,))
            row = cur.fetchone()
        # the link itself is never sent back (a stolen session cannot read it); only its host
        return {"saved": bool(row), "host": row["host"] if row else None, "updated_at": row["updated_at"].isoformat() if row else None, "hosts": list(VIDEO_LINK_HOSTS)}

    @fallback_route(app.post("/api/v2/doctor/video-link"))
    def video_link_save(body: VideoLinkIn, c=Depends(h.context)):
        uid = any_doctor(c)
        from . import stepup

        stepup.require(P, c.p, S.step_up_window_s, "video_link.save")  # where patients join: a fresh check
        host = video_link_host(body.url)
        if not host:
            raise fail("link_invalid", 422, "Please paste the https link of your own Google Meet, Zoom, Microsoft Teams or Whereby room.")
        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb_auth.doctor_video_links (user_id, link_enc, host) VALUES (%s, %s, %s)"
                " ON CONFLICT (user_id) DO UPDATE SET link_enc = EXCLUDED.link_enc, host = EXCLUDED.host, updated_at = now()",
                (uid, secretbox.seal(S, body.url.strip(), "vlink:" + uid), host),
            )
            P._audit(cur, "video_link.save", uid, details={"host": host})
        return {"saved": True, "host": host}

    @fallback_route(app.post("/api/v2/doctor/video-link/remove"))
    def video_link_remove(c=Depends(h.context)):
        uid = any_doctor(c)
        with tx("mb_auth") as cur:
            cur.execute("DELETE FROM mb_auth.doctor_video_links WHERE user_id = %s", (uid,))
            P._audit(cur, "video_link.remove", uid)
        return {"saved": False, "host": None}

    return sched
