-- MedBridge SaaS | M9-TZ synthetic seed: every seeded visit and open time from ONE clock, in the clinic's
-- zone (m9/TIMEZONE-REPORT.md). Seeds 0001 and 0004 placed them with two clocks: 0001 from the UTC hour of
-- its own now(), 0004 from the India day of another transaction's now(). A test that worked out "the
-- seeded visit's day" from its own clock (now + 2 hours, unrounded) then looked at another India day
-- whenever the hour rounding crossed India's midnight (16:30 to 17:00 UTC: CI run 49589711882).
--
-- This file moves those rows (by their fixed ids) to times computed from mb.seed_now() (migration 0027):
--   * Dr Farah's visit with Asha (slot ...0001): the clinic's wall-clock hour at the seed moment + 2 hours
--     (mb.seed_visit_start; frontend/src/saas/shell/zone.ts seedVisitStart is the same formula);
--   * Dr Kiran's visit with Ravi (...0002) and Dr Farah's open time (...0003): that hour + 1 day / + 2 days,
--     at half past (clear of 0004's 15:00, 15:20, 15:40 India times);
--   * 0004's open times: the same India wall times as before (15:00 + 20 min steps, 18:00 + 30 min steps),
--     on the India day of the seed moment + d.
-- Only on a database seeded just now: 0001's visit is still the one it placed one to two hours ahead.
-- An older database (the private review database, seeded on 13 Dec) is left exactly as it is.
-- The seed clock is mb.seed_now(): MB_SEED_NOW for the migrate script, the page's clock in the demo.
SET search_path = mb, public;

DO $$
DECLARE tz CONSTANT TEXT := 'Asia/Kolkata'; at TIMESTAMPTZ := seed_now(); h TIMESTAMPTZ; d0 DATE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM slots WHERE id = '12000000-0000-0000-0000-000000000001'
                 AND starts_at > now() + interval '59 minutes' AND starts_at <= now() + interval '2 hours') THEN
    RETURN;
  END IF;
  h := floor_hour_in(at, tz);
  d0 := zone_day(at, tz);
  -- out of the way first, so no row meets another's old time on its way (UNIQUE (doctor_id, starts_at))
  UPDATE slots SET starts_at = starts_at + interval '400 years', ends_at = ends_at + interval '400 years'
   WHERE id IN ('12000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000003')
      OR id::text LIKE '12000000-0000-0000-0000-0000000005__' OR id::text LIKE '12000000-0000-0000-0000-0000000006__';
  UPDATE slots SET starts_at = seed_visit_start(at, tz), ends_at = seed_visit_start(at, tz) + interval '20 minutes'
   WHERE id = '12000000-0000-0000-0000-000000000001';
  UPDATE slots SET starts_at = h + interval '1 day 30 minutes', ends_at = h + interval '1 day 50 minutes'
   WHERE id = '12000000-0000-0000-0000-000000000002';
  UPDATE slots SET starts_at = h + interval '2 days 30 minutes', ends_at = h + interval '2 days 50 minutes'
   WHERE id = '12000000-0000-0000-0000-000000000003';
  -- 0004: ids ...00000005<d><m> (Dr Farah, 15:00 + m * 20) and ...00000006<d><m> (Dr Kiran, 18:00 + m * 30)
  UPDATE slots s SET starts_at = local_instant(d0 + substr(s.id::text, 35, 1)::int, 900 + substr(s.id::text, 36, 1)::int * 20, tz),
                     ends_at = local_instant(d0 + substr(s.id::text, 35, 1)::int, 920 + substr(s.id::text, 36, 1)::int * 20, tz)
   WHERE s.id::text LIKE '12000000-0000-0000-0000-0000000005__';
  UPDATE slots s SET starts_at = local_instant(d0 + substr(s.id::text, 35, 1)::int, 1080 + substr(s.id::text, 36, 1)::int * 30, tz),
                     ends_at = local_instant(d0 + substr(s.id::text, 35, 1)::int, 1110 + substr(s.id::text, 36, 1)::int * 30, tz)
   WHERE s.id::text LIKE '12000000-0000-0000-0000-0000000006__';
END $$;
