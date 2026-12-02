#!/usr/bin/env bash
# Local MySQL for THIS checkout (BC integration copy): port 3307, its own data directory.
# The other NAVFarm checkout keeps MySQL on 3306, API 2877 and web 3002; this one uses 3307, 2878 and 3003,
# so the two never share databases. Data was copied from 3306 on 25 Nov 2026 (nf_master, nf_system, nf_devco).
#
#   scripts/local-db-3307.sh start | stop | status
#
# The server does not start by itself after a reboot: run "start" before `pnpm nx serve api`.
set -euo pipefail

PORT=3307
DATADIR=/opt/homebrew/var/mysql-bcint-3307
SOCKET=/tmp/mysql-bcint-3307.sock
PIDFILE="$DATADIR/mysqld-3307.pid"
LOG="$DATADIR.err"
MYSQLD=${MYSQLD:-/opt/homebrew/bin/mysqld}
MYSQLADMIN=${MYSQLADMIN:-/opt/homebrew/bin/mysqladmin}

running() { "$MYSQLADMIN" --protocol=TCP -h127.0.0.1 -P"$PORT" -uroot ping >/dev/null 2>&1; }

case "${1:-status}" in
  start)
    if running; then echo "MySQL $PORT already running."; exit 0; fi
    "$MYSQLD" --datadir="$DATADIR" --port="$PORT" --bind-address=127.0.0.1 \
      --socket="$SOCKET" --mysqlx=OFF --pid-file="$PIDFILE" --log-error="$LOG" --daemonize
    for _ in $(seq 1 30); do running && { echo "MySQL $PORT started."; exit 0; }; sleep 1; done
    echo "MySQL $PORT did not answer; see $LOG" >&2; exit 1
    ;;
  stop)
    if ! running; then echo "MySQL $PORT is not running."; exit 0; fi
    "$MYSQLADMIN" --protocol=TCP -h127.0.0.1 -P"$PORT" -uroot shutdown && echo "MySQL $PORT stopped."
    ;;
  status)
    if running; then echo "MySQL $PORT is running (data: $DATADIR)."; else echo "MySQL $PORT is stopped."; exit 1; fi
    ;;
  *)
    echo "Usage: $0 start|stop|status" >&2; exit 2
    ;;
esac
