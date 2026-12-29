// P2 (owner-approved assessment 2026-12-28, section 9): the countdown on "Send a new code" (code screens).
import { useEffect, useState } from "react";

/** P2: "0:42" for a countdown in seconds. */
export function mmss(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** P2 (assessment section 9): the 60 s pause before Send a new code, from the server's resend_after when it gives
 * one. Ticks once a second only while it runs; cleared when the screen changes. */
export function useCountdown(): [number, (sec: number | undefined) => void] {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const id = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= until) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [until]);
  const left = until > now ? Math.ceil((until - now) / 1000) : 0;
  const start = (sec: number | undefined) => {
    const n = Date.now();
    setNow(n);
    setUntil(sec && sec > 0 ? n + sec * 1000 : 0);
  };
  return [left, start];
}

