#!/bin/bash
# start|stop the one throwaway PostgreSQL 16 for P5.2 (/tmp/p52-pg, port 56520). Caller holds pw.lock.
PG=/workspace/.tools/pg/bin
case "$1" in
start)
  [ -d /tmp/p52-pg ] || $PG/initdb -D /tmp/p52-pg -U postgres -A trust > /tmp/p52-initdb.log 2>&1
  nohup $PG/postgres -D /tmp/p52-pg -p 56520 -k /tmp -c listen_addresses=127.0.0.1 -c max_connections=60 -c shared_buffers=64MB -c fsync=off -c synchronous_commit=off -c full_page_writes=off >> /tmp/p52-pg.log 2>&1 &
  echo $! > /tmp/p52-pg.pid
  for i in $(seq 1 30); do $PG/pg_isready -h 127.0.0.1 -p 56520 -q && break; sleep 1; done
  echo "PG PID $(cat /tmp/p52-pg.pid)";;
stop)
  [ -f /tmp/p52-pg.pid ] && kill -INT $(cat /tmp/p52-pg.pid) && sleep 2; rm -f /tmp/p52-pg.pid; echo stopped;;
esac
