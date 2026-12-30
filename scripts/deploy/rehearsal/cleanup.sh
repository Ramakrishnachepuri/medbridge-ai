#!/bin/bash
# Stop every process the rehearsal started (by PID) and remove REH_WORK (keys, dumps, tokens).
W=${REH_WORK:-/tmp/mb-rehearsal}
for p in $(pgrep -f "run-all[.]sh"); do kill "$p" 2> /dev/null; done
for f in "$W/api-old.pid" "$W/api-rc.pid"; do [ -f "$f" ] && kill "$(cat "$f")" 2> /dev/null; done
P=$(head -1 "$W/data/postmaster.pid" 2> /dev/null); [ -n "$P" ] && kill "$P" 2> /dev/null
sleep 2; [ -d "$W/data" ] && chmod 700 "$W/data"; rm -rf "$W"; echo "cleanup done"
