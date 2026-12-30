#!/bin/bash
# Retry wrapper for a shared machine: take the lock file REH_LOCK (90 s waits) and run the full rehearsal in one hold.
#   REH_LOCK=<lock file> OLD_DIR=... RC_DIR=... bash run-locked.sh
D0=$(cd "$(dirname "$0")" && pwd); cd "$D0" || exit 1
: "${REH_LOCK:?REH_LOCK must name the shared lock file}"
O=${REH_OUT:-$D0/out}; mkdir -p "$O/logs"
while :; do
  flock -E 75 -w 90 "$REH_LOCK" bash ./run-all.sh > "$O/logs/run-all.log" 2>&1; rc=$?
  [ $rc -eq 75 ] || break
  echo "lock wait $(date -u +%T)" >> "$O/logs/lock-waits.log"
done
echo "EXIT $rc $(date -u +%T)" >> "$O/logs/lock-waits.log"
