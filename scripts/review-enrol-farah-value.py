#!/usr/bin/env python3
"""Make the one-time REVIEW_ENROL_FARAH value for the review API, on YOUR OWN computer. Stdlib only.

  python3 scripts/review-enrol-farah-value.py              valid for 30 minutes (the maximum)
  python3 scripts/review-enrol-farah-value.py --minutes 20

1. In your password manager, generate a random enrolment code of 32 or more characters and save it
   (for example as "MB review Farah enrolment code").
2. Run this script and paste that code at the hidden prompt, twice. Nothing you type is shown.
3. It prints ONE line, the Render value: mbfe1.<expiry>.<sha256 of the code>. Put it in Render as
   REVIEW_ENROL_FARAH on medbridge-review-api. Render then holds only a hash of the code, never the
   code itself, and the value stops working at the expiry time or after its first use.
4. On the enrolment page you paste the CODE (from the password manager), never the Render value.

Never paste the code or the value into a chat, an email, a ticket or a screenshot; Hark never needs
them. The script reads nothing from the network and writes no file.
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import sys
import time

MIN_CODE_LEN, MAX_CODE_LEN = 32, 256
MAX_MINUTES = 30


def make_value(code: str, minutes: int, now: float | None = None) -> str:
    if not (MIN_CODE_LEN <= len(code) <= MAX_CODE_LEN):
        raise ValueError(f"the enrolment code must be {MIN_CODE_LEN} to {MAX_CODE_LEN} characters")
    if not (1 <= minutes <= MAX_MINUTES):
        raise ValueError(f"--minutes must be 1 to {MAX_MINUTES}")
    exp = int((time.time() if now is None else now) + minutes * 60)
    return f"mbfe1.{exp}.{hashlib.sha256(code.encode()).hexdigest()}"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Make the one-time REVIEW_ENROL_FARAH value (prints only the Render value).")
    ap.add_argument("--minutes", type=int, default=MAX_MINUTES, help=f"how long the value works, 1 to {MAX_MINUTES} (default {MAX_MINUTES})")
    args = ap.parse_args(argv)
    code = getpass.getpass("Enrolment code from your password manager (hidden): ").strip()
    again = getpass.getpass("The same code again (hidden): ").strip()
    if code != again:
        print("The two codes differ. Nothing was made.", file=sys.stderr)
        return 2
    try:
        value = make_value(code, args.minutes)
    except ValueError as e:
        print(f"{e}. Nothing was made.", file=sys.stderr)
        return 2
    until = time.strftime("%H:%M %Z", time.localtime(int(value.split(".")[1])))
    print(f"Set this in Render as REVIEW_ENROL_FARAH (medbridge-review-api). It works once, until {until}:", file=sys.stderr)
    print(value)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
