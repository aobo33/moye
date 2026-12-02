#!/usr/bin/env bash
# Install Moye beside PrivSeek on the aobo33 Aliyun host.
set -euo pipefail

usage() {
  echo "Usage: sudo bash privseek-aliyun-install.sh ARCHIVE EXPECTED_SHA256" >&2
  exit 2
}

[[ $# -eq 2 ]] || usage
[[ ${EUID} -eq 0 ]] || {
  echo "Run with sudo." >&2
  exit 1
}

archive=$(readlink -f "$1")
expected_sha256=$2
[[ -f "$archive" ]] || {
  echo "Archive not found: $archive" >&2
  exit 1
}
[[ $expected_sha256 =~ ^[0-9a-f]{64}$ ]] || usage
printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum --check --status

domain_conf=/etc/nginx/sites-available/privseek.cn
ip_conf=/etc/nginx/sites-available/privseek-ip-access
locations_conf=/etc/nginx/snippets/moye-privseek.conf
test -f "$domain_conf"
test -f "$ip_conf"
nginx -t
systemctl is-active --quiet nginx

domain_health_before=$(curl -kfsS --resolve privseek.cn:443:127.0.0.1 https://privseek.cn/ready)
ip_health_before=$(curl -kfsS https://127.0.0.1/ready -H 'Host: 47.103.62.23')

release_id="1.1.0-$(date -u +%Y%m%dT%H%M%SZ)"
release="/var/www/moye/releases/$release_id"
backup="/var/backups/moye/$release_id"
test ! -e "$release"
test ! -e "$backup"
install -d -m 700 "$backup"
cp -a "$domain_conf" "$backup/privseek.cn"
cp -a "$ip_conf" "$backup/privseek-ip-access"
if [[ -f "$locations_conf" ]]; then
  cp -a "$locations_conf" "$backup/moye-privseek.conf"
fi
old_target=$(readlink -f /var/www/moye/current 2>/dev/null || true)

rollback() {
  status=$?
  trap - ERR
  cp -a "$backup/privseek.cn" "$domain_conf"
  cp -a "$backup/privseek-ip-access" "$ip_conf"
  if [[ -f "$backup/moye-privseek.conf" ]]; then
    cp -a "$backup/moye-privseek.conf" "$locations_conf"
  else
    rm -f "$locations_conf"
  fi
  if [[ -n "$old_target" ]]; then
    ln -s "$old_target" /var/www/moye/current.next
    mv -Tf /var/www/moye/current.next /var/www/moye/current
  else
    rm -f /var/www/moye/current
  fi
  if nginx -t; then
    systemctl reload nginx
  fi
  echo "Deployment failed; previous Nginx configuration was restored." >&2
  echo "Backup: $backup" >&2
  exit "$status"
}
trap rollback ERR

install -d -m 755 /var/www/moye /var/www/moye/releases "$release"
tar --no-same-owner -xzf "$archive" -C "$release"
test -f "$release/index.html"
find "$release" -type d -exec chmod 755 {} +
find "$release" -type f -exec chmod 644 {} +

cat > "$locations_conf" <<'NGINX'
# Moye is a static application; all other paths remain on PrivSeek.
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

python3 - "$domain_conf" "$ip_conf" <<'PY'
from pathlib import Path
import re
import sys

include = 'include /etc/nginx/snippets/moye-privseek.conf;'

def server_blocks(text):
    for match in re.finditer(r'\bserver\s*\{', text):
        opening = text.find('{', match.start())
        depth = 0
        for index in range(opening, len(text)):
            if text[index] == '{':
                depth += 1
            elif text[index] == '}':
                depth -= 1
                if depth == 0:
                    yield opening, index + 1
                    break

for raw_path in sys.argv[1:]:
    path = Path(raw_path)
    text = path.read_text()
    if include in text:
        continue
    insertions = []
    for start, end in server_blocks(text):
        block = text[start:end]
        if re.search(r'^\s*listen\s+.*\b443\b', block, re.MULTILINE):
            insertions.append(start + 1)
    if len(insertions) != 1:
        raise RuntimeError(f'Expected one HTTPS server block in {path}, found {len(insertions)}')
    line = f'\n    {include}\n'
    for position in reversed(insertions):
        text = text[:position] + line + text[position:]
    path.write_text(text)
PY

ln -s "$release" /var/www/moye/current.next
mv -Tf /var/www/moye/current.next /var/www/moye/current
nginx -t
systemctl reload nginx
systemctl is-active --quiet nginx

python3 - "$release" <<'PY'
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import hashlib
import ssl
import sys
import time

root = Path(sys.argv[1])
files = sorted(path for path in root.rglob('*') if path.is_file())
hosts = (
    'privseek.cn',
    '47.103.62.23',
)
context = ssl._create_unverified_context()

def request(path, host):
    return Request('https://127.0.0.1' + path, headers={'Host': host})

for attempt in range(40):
    try:
        with urlopen(request('/moye/app.js', hosts[0]), timeout=3, context=context) as response:
            if response.read() == (root / 'app.js').read_bytes():
                break
    except Exception:
        pass
    time.sleep(0.25)
else:
    raise RuntimeError('Nginx did not activate the new release')

for host in hosts:
    for path in files:
        relative = path.relative_to(root).as_posix()
        with urlopen(request('/moye/' + relative, host), timeout=10, context=context) as response:
            if hashlib.sha256(response.read()).digest() != hashlib.sha256(path.read_bytes()).digest():
                raise RuntimeError(f'HTTP content mismatch: {host}/moye/{relative}')
            if relative.endswith('.js') and 'javascript' not in response.headers.get('Content-Type', ''):
                raise RuntimeError(f'Unexpected script MIME type: {host}/moye/{relative}')
    try:
        urlopen(request('/moye/does-not-exist.js', host), timeout=10, context=context)
        raise RuntimeError(f'Missing asset must return 404: {host}')
    except HTTPError as error:
        if error.code != 404:
            raise
print(f'Verified {len(files)} files on the domain and public IP virtual hosts.')
PY

domain_health_after=$(curl -kfsS --resolve privseek.cn:443:127.0.0.1 https://privseek.cn/ready)
ip_health_after=$(curl -kfsS https://127.0.0.1/ready -H 'Host: 47.103.62.23')
test "$domain_health_before" = "$domain_health_after"
test "$ip_health_before" = "$ip_health_after"

trap - ERR
printf 'DEPLOYED_RELEASE=%s\nBACKUP=%s\nPRIVSEEK_HEALTH=%s\nURL=https://privseek.cn/moye/\n' \
  "$release" "$backup" "$domain_health_after"
