#!/bin/sh
cd "$(dirname "$0")" || exit 1
moye_url=http://127.0.0.1:8765/moye/
moye_ready() {
  curl -fsS --max-time 2 "${moye_url}api/session" 2>/dev/null | /usr/bin/python3 -c 'import sys,json; sys.exit("user" not in json.load(sys.stdin))' 2>/dev/null
}
if moye_ready; then
  open "$moye_url"
  exit
fi
node scripts/start-moye.cjs <&0 &
moye_pid=$!
trap 'kill "$moye_pid" 2>/dev/null' EXIT
trap 'exit' INT TERM
while kill -0 "$moye_pid" 2>/dev/null; do
  if moye_ready; then
    open "$moye_url"
    break
  fi
  sleep 1
done
wait "$moye_pid"
