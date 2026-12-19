#!/usr/bin/env bash
# MedBridge PRODUCTION database connection rules (Neon Free, PostgreSQL 16). Sourced by scripts/review-dburl.sh
# when MB_PROD_DB=1 (every scripts/prod/*.sh sets it), so the review export, restore, ledger, replay and
# table-count scripts run unchanged against production with these rules instead of the review ones:
#
#   * only postgresql:// or postgres:// URLs with one host; key=value strings are refused
#   * every TCP host (anything but a Unix socket on this machine) must use
#     sslmode=verify-full: the certificate chain AND the host name are checked, so no proxy in the middle can
#     read or change the data. A URL without sslmode gets sslmode=verify-full&sslrootcert=<MB_PROD_SSLROOTCERT,
#     default "system" = the operating system's CAs, libpq 16+>. require, verify-ca, prefer, allow, disable:
#     refused (exit 5)
#   * the session is then confirmed encrypted on the CLIENT side (psql \conninfo says "SSL connection").
#     pg_stat_ssl is not used here: Neon's proxy terminates TLS, so the server always reports ssl = false
#     (https://neon.com/docs/connect/connect-securely, "Check that a connection is encrypted")
#   * local TCP hosts (localhost, 127.0.0.1, ::1) follow exactly the same rules; the local rehearsal
#     (scripts/prod/rehearse-local.sh) points MB_PROD_SSLROOTCERT at its throwaway certificate authority
#
# Run directly to see what a URL becomes (the password is masked):   bash scripts/prod/prod-db.sh '<url>'

mb_db_url() {
  local url="$1" rest host query mode kv root="${MB_PROD_SSLROOTCERT:-system}"
  case "$url" in
    postgresql://* | postgres://*) ;;
    *) echo "refusing: use a postgresql:// URL (Neon: Connect > Connection string)" >&2; return 5 ;;
  esac
  rest="${url#*://}"; query=""
  if [[ "$rest" == *\?* ]]; then query="${rest#*\?}"; rest="${rest%%\?*}"; fi
  rest="${rest%%/*}"; host="${rest##*@}"
  if [[ "$host" == *,* ]]; then echo "refusing: one database host only" >&2; return 5; fi
  if [[ "$host" == \[* ]]; then host="${host%%]*}"; host="${host#[}"; else host="${host%%:*}"; fi
  IFS='&' read -r -a kvs <<< "$query"
  mode=""
  for kv in "${kvs[@]}"; do
    case "$kv" in
      host=* | hostaddr=*) host="${kv#*=}"; host="${host//%2F//}"; host="${host//%2f//}" ;;
      sslmode=*) mode="${kv#sslmode=}" ;;
    esac
  done
  case "$host" in /*) printf '%s\n' "$url"; return 0 ;; esac          # Unix socket on this machine only
  case "$mode" in
    verify-full) printf '%s\n' "$url" ;;
    "")
      local sep="?"; [ -n "$query" ] && sep="&"
      printf '%s%ssslmode=verify-full&sslrootcert=%s\n' "$url" "$sep" "$root" ;;
    *) echo "refusing: production needs sslmode=verify-full (got sslmode=$mode). Copy the Neon string and end it with ?sslmode=verify-full&sslrootcert=system" >&2; return 5 ;;
  esac
}

mb_assert_tls() {
  local url="$1" checked info
  checked="$(mb_db_url "$url")" || return 5
  case "$checked" in *sslmode=verify-full*) ;; *) return 0 ;; esac   # Unix socket: no network
  info="$(psql "$checked" -v ON_ERROR_STOP=1 -X -c '\conninfo' 2>/dev/null)" || { echo "refusing: cannot connect with sslmode=verify-full (certificate or host name check failed, or wrong password)" >&2; return 5; }
  case "$info" in *"SSL connection"*) ;; *) echo "refusing: the database session is not encrypted" >&2; return 5 ;; esac
}

# sha256 of a file, hex only (sha256sum on Linux, shasum on macOS).
mb_sha256() {
  if command -v sha256sum > /dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  mb_db_url "${1:?postgresql:// URL}" | sed -E 's#^(postgres(ql)?://[^:@/?]*):[^@/?]*@#\1:***@#'
fi
