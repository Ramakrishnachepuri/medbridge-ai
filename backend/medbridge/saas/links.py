"""Where a link in a MedBridge email opens (M10 final, links track).

On production the site root (/) is the frozen v1.1.1 app, which reads none of the SaaS links, so every account
or appointment link in an email names one of the SaaS workspace pages. A one-time token always sits in the URL
fragment (never sent to a server, never in a Referer header); the page reads it once, clears it from the address
bar and sends it only in a request body.
"""

from __future__ import annotations

from collections.abc import Iterable

# The SaaS pages a link in an email may open. On production the site root is the frozen v1.1.1 app, so no
# account or appointment link ever points at the root.
WORKSPACE_PAGES = ("patient.html", "family.html", "doctor.html", "admin.html")


def page_for_roles(roles: Iterable[str] | None, staff: bool = False) -> str:
    """The workspace page an account with these active roles signs in on: a doctor on doctor.html, any other staff role on admin.html, a family member who is not also a
    patient on family.html, everyone else (a patient, or an account with no role yet) on patient.html."""
    have = set(roles or ())
    if "doctor" in have:
        return "doctor.html"
    if staff or have & {"tenant_admin", "platform_admin"}:
        return "admin.html"
    if "family_member" in have and "patient" not in have:
        return "family.html"
    return "patient.html"
