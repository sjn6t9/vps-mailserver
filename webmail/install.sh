#!/usr/bin/env bash
# =====================================================================
#  SJN Mail — new webmail for mail.sjn.bd
#
#    bash install.sh            install or update
#    bash install.sh uninstall  put the old webmail back on mail.sjn.bd
#
#  It adds one container and one Caddy file. The mail server (Stalwart),
#  the mail itself and the old webmail (Roundcube) are not changed: the old
#  one stays on mail.mamandmam.bd, mail.aho.bd and mail.alhaqqint.com.
#  If any step fails, the web server settings go back to how they were.
# =====================================================================
set -uo pipefail
HOST="${SJNMAIL_HOST:-mail.sjn.bd}"; PORT=8890
SRC="$(cd "$(dirname "$0")" && pwd)"; BASE="${SJNMAIL_BASE:-/opt/sjnmail}"
CDIR="${CADDY_DIR:-/etc/caddy}"; CF="$CDIR/Caddyfile"; OLD="$CDIR/mail.caddy"; NEW="$CDIR/sjnmail.caddy"
ok()  { echo -e "\033[1;32m[OK]\033[0m $*"; }
die() { echo -e "\033[1;31m[X]\033[0m $*"; exit 1; }

[ "$(id -u)" = 0 ] || die "root হিসেবে চালান"
[ -f "$CF" ] || die "$CF পাওয়া যায়নি। স্ক্রিনশট Claude কে দিন।"

reload_caddy() { if systemctl is-active --quiet caddy 2>/dev/null; then systemctl reload caddy; else caddy reload --config "$CF" --adapter caddyfile; fi; }
backup() { mkdir -p "$BASE/caddy-backup"; BK="$(mktemp -d "$BASE/caddy-backup/$(date +%Y%m%d%H%M%S)-XXXX")"; for f in "$CF" "$OLD" "$NEW"; do [ -f "$f" ] && cp -a "$f" "$BK/"; done; }
restore() { rm -f "$NEW"; for f in "$CF" "$OLD" "$NEW"; do [ -f "$BK/$(basename "$f")" ] && cp -a "$BK/$(basename "$f")" "$f"; done; reload_caddy >/dev/null 2>&1; }
# Takes HOST out of the address line of the old webmail ("a, b, c {"), or puts it back.
drop_host() { [ -f "$OLD" ] && awk -v h="$HOST" '/^[^ \t#{}].*\{[ \t]*$/ { l=$0; sub(/[ \t]*\{[ \t]*$/,"",l); n=split(l,a,/[ \t]*,[ \t]*/); o=""; for(i=1;i<=n;i++) if(a[i]!=h && a[i]!="https://" h) o=o (o?", ":"") a[i]; if(o!=l && o!="") { print o " {"; next } } { print }' "$OLD" > "$OLD.tmp" && cat "$OLD.tmp" > "$OLD"; rm -f "$OLD.tmp"; }
add_host() { [ -f "$OLD" ] && ! grep -qF "$HOST" "$OLD" && sed -i "0,/^mail\.[^{]*{/s/^\(mail\.[^{]*[^ {]\) *{/\1, $HOST {/" "$OLD"; }

if [ "${1:-}" = uninstall ]; then
  backup; rm -f "$NEW"; sed -i "\#^import $NEW\$#d" "$CF"; add_host
  caddy validate --config "$CF" --adapter caddyfile >/tmp/sjnmail-caddy.log 2>&1 || { tail -5 /tmp/sjnmail-caddy.log; restore; die "Caddy সেটিংসে সমস্যা, কিছু বদলানো হয়নি।"; }
  reload_caddy && (cd "$BASE" && docker compose down >/dev/null 2>&1)
  ok "$HOST এ আগের webmail ফিরে এসেছে। নতুন webmail এর ডেটা $BASE/data তে রাখা আছে।"; exit 0
fi

echo "== 1. পরীক্ষা =="
[ -f "$SRC/dist/server.mjs" ] || die "dist ফোল্ডার নেই। পুরো repo ডাউনলোড করুন।"
command -v docker >/dev/null || die "Docker নেই। আগে mail server ইনস্টল করুন।"
NET="$(docker inspect stalwart --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' 2>/dev/null | awk '{print $1}')"
[ -n "$NET" ] || die "Mail server (stalwart) চলছে না। স্ক্রিনশট Claude কে দিন।"
grep -lF "$HOST" "$CF" "$CDIR"/*.caddy 2>/dev/null | grep -vxF -e "$OLD" -e "$NEW" | grep -q . && die "$HOST অন্য একটা Caddy ফাইলে লেখা আছে। স্ক্রিনশট Claude কে দিন: $(grep -lF "$HOST" "$CF" "$CDIR"/*.caddy | tr '\n' ' ')"
ok "Mail server চলছে"

echo "== 2. নতুন webmail =="
mkdir -p "$BASE/data" && rm -rf "$BASE/app.new" && cp -r "$SRC/dist" "$BASE/app.new" || die "ফাইল কপি হয়নি"
rm -rf "$BASE/app"; mv "$BASE/app.new" "$BASE/app"; chmod -R a+rX "$BASE/app"; chown -R 1000:1000 "$BASE/data"; chmod 700 "$BASE/data"
cat > "$BASE/docker-compose.yml" <<YML
name: sjnmail
services:
  webmail:
    image: node:22-alpine
    container_name: sjnmail
    command: ["node", "/app/server.mjs"]
    user: "1000:1000"
    init: true
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    mem_limit: 600m
    environment:
      NODE_ENV: production
      PORT: "$PORT"
      DATA_DIR: /data
      IMAP_HOST: stalwart
      SMTP_HOST: stalwart
      TZ: Asia/Dhaka
    ports: ["127.0.0.1:$PORT:$PORT"]
    volumes: ["./app:/app:ro", "./data:/data"]
    logging: { options: { max-size: 5m, max-file: "3" } }
    networks: [mail]
networks:
  mail: { external: true, name: $NET }
YML
(cd "$BASE" && docker compose pull -q && docker compose up -d --force-recreate) || die "Container চালু হয়নি। ওয়েবসাইটে কিছু বদলানো হয়নি।"
for i in $(seq 1 20); do curl -fs --noproxy 127.0.0.1 "http://127.0.0.1:$PORT/api/health" >/dev/null && break; sleep 1; done
curl -fs --noproxy 127.0.0.1 "http://127.0.0.1:$PORT/api/health" >/dev/null || { docker logs --tail 15 sjnmail; die "নতুন webmail সাড়া দিচ্ছে না। ওয়েবসাইটে কিছু বদলানো হয়নি। স্ক্রিনশট Claude কে দিন।"; }
ok "চালু হয়েছে"

echo "== 3. $HOST =="
backup; drop_host
cat > "$NEW" <<CADDY
# SJN Mail webmail — added by webmail/install.sh
$HOST {
	encode gzip
	header Strict-Transport-Security "max-age=31536000"
	request_body {
		max_size 30MB
	}
	reverse_proxy 127.0.0.1:$PORT
}
CADDY
grep -qxF "import $NEW" "$CF" || printf '\nimport %s\n' "$NEW" >> "$CF"
caddy validate --config "$CF" --adapter caddyfile >/tmp/sjnmail-caddy.log 2>&1 || { tail -5 /tmp/sjnmail-caddy.log; restore; die "Caddy সেটিংসে সমস্যা, আগের অবস্থা ফেরত দেওয়া হয়েছে। স্ক্রিনশট Claude কে দিন।"; }
reload_caddy || { restore; die "Caddy reload হয়নি, আগের অবস্থা ফেরত দেওয়া হয়েছে।"; }
if [ -z "${SKIP_HTTPS_CHECK:-}" ]; then
  for i in $(seq 1 15); do curl -fs --noproxy "$HOST" --resolve "$HOST:443:127.0.0.1" "https://$HOST/api/health" >/dev/null && G=1 && break; sleep 2; done
  [ -n "${G:-}" ] || { restore; die "https://$HOST সাড়া দেয়নি, আগের webmail ফেরত দেওয়া হয়েছে। স্ক্রিনশট Claude কে দিন।"; }
fi
echo; ok "শেষ। খুলুন: https://$HOST"
echo "   hello@sjn.bd দিয়ে login করে + চেপে বাকি mailbox গুলো যোগ করুন।"
echo "   আগের webmail এ ফিরতে চাইলে: bash $SRC/install.sh uninstall"
