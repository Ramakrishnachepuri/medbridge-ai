#!/usr/bin/env bash
# TLS guard for every review database script (export, restore, table counts). Sourced by them, or run
# directly to see what a URL becomes:   bash scripts/review-dburl.sh '<postgresql:// URL>'
#
# Rules (a remote host is anything other than localhost, 127.0.0.1, ::1 or a Unix socket):
#   * only postgresql:// or postgres:// URLs with one host; key=value strings are refused
#   * remote + sslmode disable, allow or prefer      -> refused (exit 5): those can fall back to plain text
#   * remote + sslmode require, verify-ca, verify-full -> kept as given
#   * remote + no sslmode -> sslmode=require is added; with REVIEW_DB_SSLROOTCERT set (a CA file, or
#     "system" for the operating system's trusted CAs, libpq 16+) sslmode=verify-full and that
#     sslrootcert are added instead, which also checks the server's certificate and host name
#   * REVIEW_DB_REQUIRE_TLS=1 applies the remote rules to local hosts too (CI uses it)
# After connecting, mb_assert_tls checks pg_stat_ssl for the session itself and refuses (exit 5) a
# session that is not encrypted. Run directly, it prints the resulting URL with the password masked.

mb_db_url() {
  local url="$1" rest host query mode local_host=0
  case "$url" in
    postgresql://* | postgres://*) ;;
    *) echo "refusing: use a postgresql:// URL (Render: Info > External Database URL)" >&2; return 5 ;;
  esac
  rest="${url#*://}"
  query=""
  if [[ "$rest" == *\?* ]]; then query="${rest#*\?}"; rest="${rest%%\?*}"; fi
  rest="${rest%%/*}"          # authority: [user[:password]@]host[:port]
  host="${rest##*@}"
  if [[ "$host" == *,* ]]; then echo "refusing: one database host only" >&2; return 5; fi
  if [[ "$host" == \[* ]]; then host="${host%%]*}"; host="${host#[}"; else host="${host%%:*}"; fi
  # host= / hostaddr= in the query string win over the authority part
  local kv
  IFS='&' read -r -a kvs <<< "$query"
  mode=""
  for kv in "${kvs[@]}"; do
    case "$kv" in
      host=* | hostaddr=*) host="${kv#*=}"; host="${host//%2F//}"; host="${host//%2f//}" ;;
      sslmode=*) mode="${kv#sslmode=}" ;;
    esac
  done
  case "$host" in
    "" | localhost | 127.0.0.1 | ::1 | /*) local_host=1 ;;
  esac
  if [ "$local_host" = 1 ] && [ "${REVIEW_DB_REQUIRE_TLS:-}" != "1" ]; then
    printf '%s\n' "$url"; return 0
  fi
  case "$mode" in
    require | verify-ca | verify-full) printf '%s\n' "$url" ;;
    "")
      local sep="?"; [ -n "$query" ] && sep="&"
      if [ -n "${REVIEW_DB_SSLROOTCERT:-}" ]; then
        printf '%s%ssslmode=verify-full&sslrootcert=%s\n' "$url" "$sep" "$REVIEW_DB_SSLROOTCERT"
      else
        printf '%s%ssslmode=require\n' "$url" "$sep"
      fi ;;
    *) echo "refusing: sslmode=$mode can send the database password and data unencrypted. Use sslmode=require (or verify-full)." >&2; return 5 ;;
  esac
}

# Refuses (exit 5) when the session to $1 is not TLS-encrypted (skipped for local hosts unless
# REVIEW_DB_REQUIRE_TLS=1, same rule as above).
mb_assert_tls() {
  local url="$1" checked
  checked="$(REVIEW_DB_REQUIRE_TLS="${REVIEW_DB_REQUIRE_TLS:-}" mb_db_url "$url")" || return 5
  case "$checked" in *sslmode=*) ;; *) return 0 ;; esac   # local, not required
  local ssl
  ssl="$(psql "$checked" -v ON_ERROR_STOP=1 -tAc "SELECT coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false)")" || return 5
  if [ "$ssl" != "t" ]; then echo "refusing: the database session is not encrypted (pg_stat_ssl.ssl = $ssl)" >&2; return 5; fi
}

# sha256 of a file, hex only (sha256sum on Linux, shasum on macOS).
mb_sha256() {
  if command -v sha256sum > /dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# Production (scripts/prod/prod-db.sh, MB_PROD_DB=1): Neon terminates TLS at its proxy, so pg_stat_ssl reads
# false even for an encrypted session (https://neon.com/docs/connect/connect-securely). The production
# scripts set MB_PROD_DB=1, and these two functions are then replaced by the stricter production rules
# (remote = sslmode=verify-full only, encryption confirmed on the client side). Unset = review rules above.
if [ "${MB_PROD_DB:-}" = "1" ]; then
  . "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/prod/prod-db.sh"
fi

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  mb_db_url "${1:?postgresql:// URL}" | sed -E 's#^(postgres(ql)?://[^:@/?]*):[^@/?]*@#\1:***@#'
fi
