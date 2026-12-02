#!/usr/bin/env bash
# Install the verified 1.1.0 release alongside the existing gomoku-kid website.
set -euo pipefail

if [[ ${EUID} -ne 0 ]]; then
  echo 'Run with sudo: sudo bash aliyun-install.sh /path/to/archive.tar.gz' >&2
  exit 1
fi

archive=$(readlink -f "${1:?Provide the deployment archive path}")
expected_sha256=b2141004f831e8f57048e5749a44dc17928405b917873b44140d388765e65a65
printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum --check --status
nginx -t
systemctl is-active --quiet nginx

site_conf=/etc/nginx/conf.d/gomoku-kid.conf
route_conf=/etc/nginx/default.d/moye.conf
test -f "$site_conf"
release_id="1.1.0-$(date -u +%Y%m%dT%H%M%SZ)"
release="/var/www/moye/releases/$release_id"
backup="/var/backups/moye/$release_id"
test ! -e "$release"
test ! -e "$backup"
install -d -m 700 "$backup"
cp -a "$site_conf" "$backup/gomoku-kid.conf"
if [[ -f "$route_conf" ]]; then cp -a "$route_conf" "$backup/moye.conf"; fi
old_target=$(readlink /var/www/moye/current || true)
if [[ -e /var/www/moye/current && ! -L /var/www/moye/current ]]; then
  echo '/var/www/moye/current is not a symlink; refusing to replace it.' >&2
  exit 1
fi
original_root_hash=$(curl -fsS http://127.0.0.1/ | sha256sum | cut -d ' ' -f 1)

rollback() {
  status=$?
  trap - ERR
  cp -a "$backup/gomoku-kid.conf" "$site_conf"
  if [[ -f "$backup/moye.conf" ]]; then
    cp -a "$backup/moye.conf" "$route_conf"
  else
    rm -f "$route_conf"
  fi
  if [[ -n "$old_target" ]]; then
    ln -sfn "$old_target" /var/www/moye/current.rollback
    mv -Tf /var/www/moye/current.rollback /var/www/moye/current
  else
    rm -f /var/www/moye/current
  fi
  nginx -t && systemctl reload nginx
  echo "Deployment failed; restored previous configuration. Backup: $backup" >&2
  exit "$status"
}
trap rollback ERR

install -d -m 755 /var/www/moye /var/www/moye/releases "$release"
tar --no-same-owner -xzf "$archive" -C "$release"
test -f "$release/index.html"
find "$release" -type d -exec chmod 755 {} +
find "$release" -type f -exec chmod 644 {} +
ln -s "$release" /var/www/moye/current.new
mv -Tf /var/www/moye/current.new /var/www/moye/current

cat > "$route_conf" <<'NGINX'
# Moye static editor. Included in both existing HTTP server blocks.
location = /moye {
    return 301 /moye/;
}

location ^~ /moye/ {
    alias /var/www/moye/current/;
    index index.html;
    autoindex off;
    add_header Cache-Control "no-cache" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "no-referrer" always;
}
NGINX

python3 - "$site_conf" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
text = path.read_text()
directive = 'include /etc/nginx/default.d/moye.conf;'
if directive not in text:
    if text.count('server {') != 1:
        raise RuntimeError('Unexpected existing website configuration; stopping safely.')
    path.write_text(text.replace('server {', 'server {\n    ' + directive, 1))
PY

nginx -t
systemctl reload nginx
systemctl is-active --quiet nginx

python3 - "$release" <<'PY'
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
import hashlib
import sys
import time
root = Path(sys.argv[1])
files = sorted(path for path in root.rglob('*') if path.is_file())
# A reload signals nginx asynchronously; wait for the new workers to serve this release.
for attempt in range(40):
    try:
        with urlopen('http://127.0.0.1/moye/app.js', timeout=2) as response:
            ready = response.read() == (root / 'app.js').read_bytes()
        if ready:
            break
    except (HTTPError, URLError):
        pass
    time.sleep(0.25)
else:
    raise RuntimeError('nginx did not activate the new release')
for path in files:
    relative = path.relative_to(root).as_posix()
    with urlopen('http://127.0.0.1/moye/' + relative, timeout=10) as response:
        if hashlib.sha256(response.read()).digest() != hashlib.sha256(path.read_bytes()).digest():
            raise RuntimeError('HTTP content mismatch: ' + relative)
        if relative.endswith('.js') and 'javascript' not in response.headers.get('Content-Type', ''):
            raise RuntimeError('Unexpected script MIME type: ' + relative)
with urlopen('http://127.0.0.1/moye/', timeout=10) as response:
    assert '墨页' in response.read().decode('utf-8')
try:
    urlopen('http://127.0.0.1/moye/does-not-exist.js', timeout=10)
    raise RuntimeError('Missing assets must return HTTP 404')
except HTTPError as error:
    assert error.code == 404
print('Verified all %d uploaded files over HTTP, script MIME types, homepage and missing asset handling.' % len(files))
PY

current_root_hash=$(curl -fsS http://127.0.0.1/ | sha256sum | cut -d ' ' -f 1)
test "$original_root_hash" = "$current_root_hash"
trap - ERR
printf 'DEPLOYED_RELEASE=%s\nBACKUP=%s\nROOT_WEBSITE_UNCHANGED=%s\nURL=http://47.103.62.23/moye/\n' "$release" "$backup" "$current_root_hash"
