// Named testers: the Platform Admin card (Accounts page). Add an existing account by its email with a reason and an
// end date (a fresh authenticator code is asked when needed), see the list, revoke with a reason. The server checks
// everything again (platform admin, two-step session, step-up, two-step sign-in on the account, at most 5) and audits it.
import { useCallback, useEffect, useState } from "react";
import { BTN, BTN_SMALL, CARD, INPUT } from "../ds";
import type { Lang } from "../shell/i18n";
import { type StepApi, errText, useStepUpRun } from "../admin/stepUpRun";
import { ApiError } from "../types";
import { untilText } from "./text";
import {
  endOfDayIndia,
  statusLabel,
  ta,
  type TestersApi,
  type TestersView,
} from "./adminText";

const bPrimary = `${BTN.primary} ${BTN_SMALL}`;
const bSecondary = `${BTN.secondary} ${BTN_SMALL}`;

export function NamedTestersCard({
  api,
  t,
  stepApi,
  lang = "en",
}: {
  api: TestersApi;
  t: string;
  stepApi?: StepApi;
  lang?: Lang;
}) {
  const [v, setV] = useState<TestersView | null>(null);
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [day, setDay] = useState("");
  const [bad, setBad] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const { run, dialog } = useStepUpRun(stepApi, lang);
  const load = useCallback(
    () =>
      api
        .list(t)
        .then(setV, (e) =>
          e instanceof ApiError && e.status === 404
            ? setGone(true)
            : setErr(errText(e)),
        ),
    [api, t],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (v && !day) setDay(v.default_until.slice(0, 10));
  }, [v, day]);
  if (gone) return null;
  const add = () => {
    const r = reason.trim();
    if (r.length < 5 || r.length > 200 || !email.trim()) return setBad(true);
    setBad(false);
    setErr(null);
    setOk(null);
    void run(async () => {
      await api.add(t, email.trim(), r, endOfDayIndia(day) ?? undefined);
      setEmail("");
      setReason("");
      setOk(ta(lang, "added"));
      await load();
    }, setErr);
  };
  const revoke = (id: string) => {
    const r = why.trim();
    if (r.length < 5 || r.length > 200) return setBad(true);
    setBad(false);
    setErr(null);
    void run(async () => {
      await api.revoke(t, id, r);
      setRevoking(null);
      setWhy("");
      setOk(ta(lang, "revoked"));
      await load();
    }, setErr);
  };
  return (
    <section
      className={`${CARD} grid gap-3 p-4`}
      data-testid="testers-card"
      aria-labelledby="testers-title"
    >
      <h2 id="testers-title" className="m-0 text-[20px] font-semibold">
        {ta(lang, "title")}
      </h2>
      <p className="m-0 text-[15px] text-[#3d3d42]">{ta(lang, "intro")}</p>
      {v ? (
        <>
          <p
            className={`m-0 text-[15px] font-semibold ${v.master_switch ? "text-[#1d6b3a]" : "text-[#8a4b00]"}`}
            data-testid="testers-master"
          >
            {ta(lang, v.master_switch ? "masterOn" : "masterOff")}
          </p>
          <p className="m-0 text-[15px]" data-testid="testers-count">
            {ta(lang, "count", { n: v.open, max: v.max })}
          </p>
          {v.items.length ? (
            <ul
              className="m-0 grid list-none gap-2 p-0"
              data-testid="testers-list"
            >
              {v.items.map((r) => (
                <li
                  key={r.id}
                  className="grid gap-1 rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]"
                  data-testid="testers-row"
                  data-status={r.status}
                >
                  <span className="font-semibold [overflow-wrap:anywhere]">
                    {r.display_name} ({r.email})
                  </span>
                  <span className="text-[14px] text-[#3d3d42]">
                    {statusLabel(lang, r.status)},{" "}
                    {ta(lang, "endsOn", {
                      d: untilText(lang, r.expires_at) ?? "",
                    })}
                  </span>
                  <span className="text-[14px] text-[#5f6166] [overflow-wrap:anywhere]">
                    {r.reason}
                  </span>
                  {v.editable && !r.revoked_at ? (
                    revoking === r.id ? (
                      <span className="grid gap-2">
                        <label className="grid gap-1 text-[15px]">
                          {ta(lang, "revokeReason")}
                          <input
                            className={INPUT}
                            maxLength={200}
                            value={why}
                            onChange={(e) => setWhy(e.target.value)}
                            aria-invalid={bad}
                            data-testid="testers-revoke-reason"
                          />
                        </label>
                        <span className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className={bPrimary}
                            onClick={() => revoke(r.id)}
                            data-testid="testers-revoke-yes"
                          >
                            {ta(lang, "revokeConfirm")}
                          </button>
                          <button
                            type="button"
                            className={bSecondary}
                            onClick={() => (setRevoking(null), setBad(false))}
                          >
                            {ta(lang, "cancel")}
                          </button>
                        </span>
                      </span>
                    ) : (
                      <span>
                        <button
                          type="button"
                          className={bSecondary}
                          onClick={() => (
                            setRevoking(r.id),
                            setWhy(""),
                            setOk(null)
                          )}
                          data-testid="testers-revoke"
                        >
                          {ta(lang, "revoke")}
                        </button>
                      </span>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p
              className="m-0 text-[15px] text-[#5f6166]"
              data-testid="testers-empty"
            >
              {ta(lang, "empty")}
            </p>
          )}
          {v.editable ? (
            <div
              className="grid gap-2 rounded-[12px] border border-[#d6cfd2] p-3"
              data-testid="testers-add"
            >
              <label className="grid gap-1 text-[15px]">
                {ta(lang, "email")}
                <input
                  className={INPUT}
                  type="email"
                  autoComplete="off"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  data-testid="testers-email"
                />
              </label>
              <label className="grid gap-1 text-[15px]">
                {ta(lang, "reason")}
                <input
                  className={INPUT}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  aria-invalid={bad}
                  data-testid="testers-reason"
                />
              </label>
              <label className="grid gap-1 text-[15px]">
                {ta(lang, "until")}
                <input
                  className={INPUT}
                  type="date"
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                  data-testid="testers-until"
                />
              </label>
              {bad ? (
                <p
                  className="m-0 text-[#800020]"
                  role="alert"
                  data-testid="testers-bad"
                >
                  {ta(lang, "reasonShort")}
                </p>
              ) : null}
              <span>
                <button
                  type="button"
                  className={bPrimary}
                  onClick={add}
                  data-testid="testers-add-button"
                >
                  {ta(lang, "add")}
                </button>
              </span>
            </div>
          ) : (
            <p
              className="m-0 text-[14px] text-[#5f6166]"
              data-testid="testers-readonly"
            >
              {ta(lang, "readOnly")}
            </p>
          )}
        </>
      ) : null}
      {ok ? (
        <p
          className="m-0 font-semibold text-[#1d6b3a]"
          role="status"
          data-testid="testers-ok"
        >
          {ok}
        </p>
      ) : null}
      {err ? (
        <p
          className="m-0 text-[#800020]"
          role="alert"
          data-testid="testers-error"
        >
          {err}
        </p>
      ) : null}
      {dialog}
    </section>
  );
}
