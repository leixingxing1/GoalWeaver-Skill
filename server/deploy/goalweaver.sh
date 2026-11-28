#!/usr/bin/env bash
# GoalWeaver server control / 织径服务管理
#   bash deploy/goalweaver.sh start | stop | restart | status | logs | run
# Settings come from deploy/goalweaver.env.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="$DIR"; [ -d "$APP/reachscope" ] || APP="$DIR/../skills/goalweaver/scripts"
ENV_FILE="$DIR/deploy/goalweaver.env"
[ -f "$ENV_FILE" ] || { echo "缺少 $ENV_FILE：先执行 cp deploy/goalweaver.env.example deploy/goalweaver.env 并修改"; exit 1; }
set -a; . "$ENV_FILE"; set +a
PY="${PYTHON:-$DIR/.venv/bin/python}"; [ -x "$PY" ] || PY="$(command -v python3)"
RUN="$DIR/run"; mkdir -p "$RUN" "${DATA_DIR:-$HOME/goalweaver-data}"
PID="$RUN/goalweaver.pid"; LOG="$RUN/goalweaver.log"
ARGS=(-m reachscope serve --host "${HOST:-0.0.0.0}" --port "${PORT:-8765}" --data-dir "${DATA_DIR:-$HOME/goalweaver-data}" --auth "${AUTH:-required}" --signup "${SIGNUP:-open}")
[ -n "${GPUS:-}" ] && ARGS+=(--gpus "$GPUS")
[ -n "${TOKEN:-}" ] && ARGS+=(--token "$TOKEN")
[ -n "${ALLOW_PATH:-}" ] && ARGS+=(--allow-path "$ALLOW_PATH")
[ -n "${MAX_UPLOAD_GB:-}" ] && ARGS+=(--max-upload-gb "$MAX_UPLOAD_GB")
running() { [ -f "$PID" ] && kill -0 "$(cat "$PID")" 2>/dev/null; }
health() { command -v curl >/dev/null && curl -s -m 5 "http://127.0.0.1:${PORT:-8765}/api/health" || true; }
case "${1:-status}" in
  run) cd "$APP"; exec "$PY" "${ARGS[@]}" ;;
  start)
    if running; then echo "已在运行（PID $(cat "$PID")）"; exit 0; fi
    cd "$APP"; nohup "$PY" "${ARGS[@]}" >> "$LOG" 2>&1 & echo $! > "$PID"
    sleep 3
    if running; then echo "已启动（PID $(cat "$PID")）：http://$(hostname -I 2>/dev/null | awk '{print $1}'):${PORT:-8765}"; health; echo; else echo "启动失败，日志："; tail -n 30 "$LOG"; exit 1; fi ;;
  stop)
    if running; then kill "$(cat "$PID")"; for _ in $(seq 20); do running || break; sleep 0.5; done; running && kill -9 "$(cat "$PID")"; echo "已停止"; else echo "没有在运行"; fi
    rm -f "$PID" ;;
  restart) "$0" stop; "$0" start ;;
  status) if running; then echo "运行中（PID $(cat "$PID")，端口 ${PORT:-8765}）"; health; echo; else echo "未运行"; fi ;;
  logs) tail -n 100 -f "$LOG" ;;
  *) echo "用法：bash deploy/goalweaver.sh start|stop|restart|status|logs|run"; exit 1 ;;
esac
