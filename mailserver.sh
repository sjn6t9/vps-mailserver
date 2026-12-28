#!/usr/bin/env bash
# =====================================================================
#  Self-hosted mail server for: mamandmam.bd, aho.bd, sjn.bd, alhaqqint.com
#  VPS: 201.18.199.223 (Ubuntu 24.04)  — mail host: mail.mamandmam.bd
#
#  Stalwart Mail Server v1 (SMTP/IMAP, spam filter, DKIM, admin panel)
#  + Roundcube webmail (Gmail-style inbox: send / receive / reply)
#  Both run in Docker. The existing Caddy web server keeps serving the
#  websites; this script only ADDS /etc/caddy/mail.caddy and one
#  "import" line to the Caddyfile (a backup is kept).
#
#  Steps:
#    bash mailserver.sh install   # 1. install (or re-install) containers
#    -> open http://201.18.199.223:8080/admin and finish the setup wizard
#    bash mailserver.sh finish    # 2. close port 8080, restart, admin via HTTPS
#    bash mailserver.sh certs     # 3. (after DNS works) real SSL for SMTP/IMAP
#    bash mailserver.sh status    # health check
#    bash mailserver.sh check     # diagnostics
# =====================================================================
set -uo pipefail

IP4="201.18.199.223"
MAILHOST="mail.mamandmam.bd"
ADMINHOST="mailadmin.mamandmam.bd"
DOMAINS=(mamandmam.bd aho.bd sjn.bd alhaqqint.com)
BASE="/opt/mailserver"
MAILCADDY="/etc/caddy/mail.caddy"

G='\033[1;32m'; Y='\033[1;33m'; R='\033[1;31m'; N='\033[0m'
ok()   { echo -e "${G}[OK]${N} $*"; }
warn() { echo -e "${Y}[!]${N} $*"; }
die()  { echo -e "${R}[X]${N} $*"; exit 1; }

[ "$(id -u)" = 0 ] || die "root হিসেবে চালান"

# mail.sjn.bd is left out once SJN Mail (webmail/install.sh) serves it
webmail_hosts() { local s=""; for d in "${DOMAINS[@]}"; do [ -f /etc/caddy/sjnmail.caddy ] && [ "$d" = sjn.bd ] && continue; s+="mail.$d, "; done; echo "${s%, }"; }

caddy_pid() { pgrep -xo caddy; }
caddyfile() {
  local pid args f
  pid="$(caddy_pid)" || return 1
  args="$(tr '\0' ' ' < /proc/$pid/cmdline)"
  f="$(echo "$args" | grep -oP -- '--config[= ]\K\S+')"
  [ -z "$f" ] && f="/etc/caddy/Caddyfile"
  case "$f" in /*) ;; *) f="$(readlink -f /proc/$pid/cwd)/$f";; esac
  echo "$f"
}
caddy_data() {
  local pid home
  pid="$(caddy_pid)" || return 1
  home="$(tr '\0' '\n' < /proc/$pid/environ 2>/dev/null | grep -oP '^XDG_DATA_HOME=\K.*')"
  [ -n "$home" ] && { echo "$home/caddy"; return; }
  home="$(tr '\0' '\n' < /proc/$pid/environ 2>/dev/null | grep -oP '^HOME=\K.*')"
  [ -z "$home" ] && home="$(getent passwd "$(ps -o user= -p "$pid" | tr -d ' ')" | cut -d: -f6)"
  echo "${home:-/root}/.local/share/caddy"
}

# Writes docker-compose.yml. $1 = "wizard" publishes 8080 on the public IP.
write_compose() {
  local WIZ="" PUB="      STALWART_PUBLIC_URL: https://${ADMINHOST}"
  # During the wizard: open 8080 on the IP and do NOT set a public URL,
  # otherwise sign-in on http://IP:8080 is rejected.
  [ "${1:-}" = "wizard" ] && { WIZ="      - \"${IP4}:8080:8080\""; PUB="      STALWART_LOG_LEVEL: info"; }
  cat > "$BASE/docker-compose.yml" <<YML
services:
  stalwart:
    image: stalwartlabs/stalwart:v1
    container_name: stalwart
    init: true
    restart: unless-stopped
    hostname: ${MAILHOST}
    environment:
${PUB}
    env_file:
      - path: ./stalwart.env
        required: false
    ports:
      - "${IP4}:25:25"
      - "${IP4}:465:465"
      - "${IP4}:587:587"
      - "${IP4}:993:993"
      - "${IP4}:143:143"
      - "${IP4}:4190:4190"
      - "127.0.0.1:10443:443"
      - "127.0.0.1:8080:8080"
${WIZ}
    volumes:
      - ./etc:/etc/stalwart
      - ./data:/var/lib/stalwart
    networks: [mailnet]

  roundcube:
    image: roundcube/roundcubemail:latest
    container_name: roundcube
    restart: unless-stopped
    depends_on: [stalwart]
    ports:
      - "127.0.0.1:8888:80"
    environment:
      ROUNDCUBEMAIL_DEFAULT_HOST: ssl://stalwart
      ROUNDCUBEMAIL_DEFAULT_PORT: "993"
      ROUNDCUBEMAIL_SMTP_SERVER: ssl://stalwart
      ROUNDCUBEMAIL_SMTP_PORT: "465"
      ROUNDCUBEMAIL_DB_TYPE: sqlite
      ROUNDCUBEMAIL_SKIN: elastic
      ROUNDCUBEMAIL_UPLOAD_MAX_FILESIZE: 25M
    volumes:
      - ./roundcube/config:/var/roundcube/config
      - ./roundcube/db:/var/roundcube/db
    networks: [mailnet]

networks:
  mailnet: {}
YML
  sed -i '/^$/d' "$BASE/docker-compose.yml"
}

write_caddy() {
  local CF="$1" BK
  cat > "$MAILCADDY" <<CADDY
# Webmail (Roundcube) — added by mailserver.sh
$(webmail_hosts) {
	request_body {
		max_size 30MB
	}
	reverse_proxy 127.0.0.1:8888
}

# Mail admin panel (Stalwart) — added by mailserver.sh
${ADMINHOST} {
	reverse_proxy https://127.0.0.1:10443 {
		header_up Host {host}
		transport http {
			tls_server_name ${MAILHOST}
			tls_insecure_skip_verify
		}
	}
}
CADDY
  BK="${CF}.before-mail.$(date +%Y%m%d%H%M%S)"
  cp -a "$CF" "$BK"
  grep -qF "import $MAILCADDY" "$CF" || printf '\nimport %s\n' "$MAILCADDY" >> "$CF"
  if caddy validate --config "$CF" --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
    if systemctl is-active --quiet caddy; then systemctl reload caddy
    else caddy reload --config "$CF" --adapter caddyfile; fi
    ok "Caddy আপডেট হয়েছে (ব্যাকআপ: $BK)"
  else
    cp -a "$BK" "$CF"; tail -5 /tmp/caddy-validate.log
    die "Caddy কনফিগে সমস্যা — আগের Caddyfile ফেরত দেওয়া হয়েছে। স্ক্রিনশট Claude কে দিন।"
  fi
}

# Stalwart runs as a non-root user inside the container: give it its folders
fix_perms() {
  local u g
  u="$(docker exec stalwart id -u 2>/dev/null)"; g="$(docker exec stalwart id -g 2>/dev/null)"
  [ -n "$u" ] && chown -R "$u:$g" "$BASE/etc" "$BASE/data" && ok "ফোল্ডারের অনুমতি ঠিক করা হয়েছে (uid $u)"
}

show_bootstrap() {
  echo; echo -e "${Y}========  সেটআপ উইজার্ড  ========${N}"
  echo "ব্রাউজারে খুলুন:  http://${IP4}:8080/admin"
  echo "Username: admin    Password: নিচের লাইনে (এই পাসওয়ার্ড কাউকে/Claude কে পাঠাবেন না)"
  docker logs stalwart 2>&1 | grep -A4 'bootstrap mode' | grep -i 'password' | tail -1
  echo -e "${Y}=================================${N}"
}

# ---------------------------------------------------------------------
do_install() {
  echo "== 1. পরীক্ষা =="
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates dnsutils jq >/dev/null

  local pid CF
  pid="$(caddy_pid)" || { ss -ltnp | grep -E ':(80|443)\s'; die "Caddy চলছে না। স্ক্রিনশট Claude কে দিন।"; }
  grep -qE 'docker|containerd' "/proc/$pid/cgroup" 2>/dev/null && \
    die "Caddy Docker এর ভেতরে চলছে — স্ক্রিনশট Claude কে দিন।"
  CF="$(caddyfile)"
  [ -f "$CF" ] || die "Caddyfile পাওয়া যায়নি ($CF)। স্ক্রিনশট Claude কে দিন।"
  ok "Caddy আছে — কনফিগ: $CF"

  if ss -ltn | grep -qE '(0\.0\.0\.0|\*|\[::\]):25\s'; then
    if systemctl is-active --quiet postfix; then
      warn "পুরনো postfix কে লোকাল (127.0.0.1) করে দিচ্ছি, যাতে OTP মেইল আগের মতো যায়।"
      postconf -e 'inet_interfaces = loopback-only'; systemctl restart postfix
    elif ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx stalwart; then
      ss -ltnp | grep ':25 '; die "port 25 অন্য কিছু ব্যবহার করছে। স্ক্রিনশট Claude কে দিন।"
    fi
  fi
  ok "port 25 ঠিক আছে"

  echo "== 2. Docker =="
  command -v docker >/dev/null || curl -fsSL https://get.docker.com | sh >/dev/null || die "Docker ইনস্টল হয়নি"
  systemctl enable --now docker >/dev/null 2>&1
  ok "Docker চালু"

  echo "== 3. Stalwart v1 + Roundcube =="
  mkdir -p "$BASE"/{etc,data,roundcube/config,roundcube/db}
  if [ -s "$BASE/etc/config.json" ]; then
    ok "Stalwart আগেই সেটআপ করা আছে — ডেটা রাখা হচ্ছে"; write_compose
  else
    # Nothing configured yet: start clean (removes the old, unconfigured test copy)
    (cd "$BASE" && docker compose down >/dev/null 2>&1) || true
    rm -rf "$BASE/stalwart"
    write_compose wizard
  fi
  cat > "$BASE/roundcube/config/custom.inc.php" <<'PHP'
<?php
$config['imap_host'] = 'ssl://stalwart:993';
$config['smtp_host'] = 'ssl://stalwart:465';
$config['smtp_user'] = '%u';
$config['smtp_pass'] = '%p';
$ssl = ['ssl' => ['verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true]];
$config['imap_conn_options'] = $ssl;
$config['smtp_conn_options'] = $ssl;
$config['product_name'] = 'Webmail';
$config['skin'] = 'elastic';
$config['draft_autosave'] = 60;
$config['create_default_folders'] = true;
$config['plugins'] = ['archive', 'zipdownload', 'markasjunk', 'managesieve', 'newmail_notifier', 'emoticons'];
$config['managesieve_host'] = 'tls://stalwart:4190';
$config['managesieve_conn_options'] = $ssl;
PHP
  (cd "$BASE" && docker compose pull -q && docker compose up -d --force-recreate) || die "কন্টেইনার চালু হয়নি"
  for i in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:8080/admin && break; sleep 3; done
  fix_perms
  ok "কন্টেইনার চালু"

  echo "== 4. Caddy =="
  write_caddy "$CF"
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    for p in 25 465 587 993 143 4190 8080; do ufw allow "$p/tcp" >/dev/null; done
  fi

  echo; ok "ইনস্টল শেষ।"
  [ -s "$BASE/etc/config.json" ] || {
    show_bootstrap
    echo "উইজার্ড শেষ হলে চালান:  bash $0 finish"
  }
}

# ---------------------------------------------------------------------
do_setpass() { # set your own setup password instead of the random one
  local a b
  read -rsp "নতুন সেটআপ পাসওয়ার্ড দিন (শুধু ইংরেজি অক্ষর ও সংখ্যা, কমপক্ষে ১২টা): " a; echo
  read -rsp "আবার দিন: " b; echo
  [ "$a" = "$b" ] || die "দুটো পাসওয়ার্ড মেলেনি"
  [[ "$a" =~ ^[A-Za-z0-9]{12,}$ ]] || die "শুধু ইংরেজি অক্ষর ও সংখ্যা, কমপক্ষে ১২টা"
  umask 077; printf 'STALWART_RECOVERY_ADMIN=admin:%s\n' "$a" > "$BASE/stalwart.env"
  [ -s "$BASE/etc/config.json" ] || write_compose wizard
  (cd "$BASE" && docker compose up -d --force-recreate stalwart) || die "Stalwart রিস্টার্ট হয়নি"
  sleep 6
  [ "$(docker exec stalwart printenv STALWART_RECOVERY_ADMIN 2>/dev/null | cut -d: -f1)" = "admin" ] \
    && ok "কন্টেইনার নতুন পাসওয়ার্ড পেয়েছে" || die "কন্টেইনার পাসওয়ার্ড পায়নি — স্ক্রিনশট Claude কে দিন"
  ok "পাসওয়ার্ড সেট হয়েছে। http://${IP4}:8080/admin এ username: admin আর এই পাসওয়ার্ড দিয়ে ঢুকুন।"
}

# ---------------------------------------------------------------------
do_finish() {
  [ -s "$BASE/etc/config.json" ] || die "উইজার্ড এখনো শেষ হয়নি (config.json নেই)। আগে http://${IP4}:8080/admin এ সেটআপ শেষ করুন।"
  rm -f "$BASE/stalwart.env"   # remove the temporary setup password
  write_compose
  (cd "$BASE" && docker compose up -d --force-recreate stalwart) >/dev/null || die "Stalwart রিস্টার্ট হয়নি"
  ufw status 2>/dev/null | grep -q "Status: active" && ufw delete allow 8080/tcp >/dev/null
  sleep 8
  docker logs --since 30s stalwart 2>&1 | grep -qi 'bootstrap mode' \
    && warn "Stalwart আবার bootstrap mode এ — স্ক্রিনশট Claude কে দিন" \
    || ok "Stalwart স্বাভাবিক মোডে চালু, port 8080 বন্ধ"
  echo "অ্যাডমিন প্যানেল (DNS বসানোর পর):  https://${ADMINHOST}/admin"
  echo "লগইন: উইজার্ডের শেষ পেজে দেওয়া admin@mamandmam.bd ও তার পাসওয়ার্ড"
}

# ---------------------------------------------------------------------
do_certs() { # copy Caddy's certificate for MAILHOST into Stalwart
  local CDATA crt
  CDATA="$(caddy_data)"
  curl -s -o /dev/null --max-time 20 "https://${MAILHOST}" || true
  for i in $(seq 1 20); do
    crt="$(find "$CDATA/certificates" -name "${MAILHOST}.crt" 2>/dev/null | head -1)"
    [ -n "$crt" ] && break; sleep 3
  done
  [ -n "$crt" ] || die "এখনো সার্টিফিকেট আসেনি — ${MAILHOST} এর A রেকর্ড ঠিক আছে তো? ১৫–৩০ মিনিট পরে আবার চালান।"
  mkdir -p "$BASE/etc/certs"
  cp "$crt" "$BASE/etc/certs/mail.crt"; cp "${crt%.crt}.key" "$BASE/etc/certs/mail.key"
  chmod 600 "$BASE/etc/certs/mail.key"
  # Daily refresh after Caddy renews
  cat > /etc/cron.daily/stalwart-certs <<CRON
#!/bin/sh
c="\$(find "$CDATA/certificates" -name "${MAILHOST}.crt" | head -1)"
[ -n "\$c" ] || exit 0
if ! cmp -s "\$c" "$BASE/etc/certs/mail.crt"; then
  cp "\$c" "$BASE/etc/certs/mail.crt"; cp "\${c%.crt}.key" "$BASE/etc/certs/mail.key"
  cd "$BASE" && docker compose restart stalwart
fi
CRON
  chmod +x /etc/cron.daily/stalwart-certs
  ok "সার্টিফিকেট কপি হয়েছে"
  echo "এখন অ্যাডমিন প্যানেলে: Settings › TLS › Certificates এ নতুন সার্টিফিকেট যোগ করুন:"
  echo "   Certificate:  File  →  /etc/stalwart/certs/mail.crt"
  echo "   Private key:  File  →  /etc/stalwart/certs/mail.key"
  echo "তারপর:  cd $BASE && docker compose restart stalwart"
}

# ---------------------------------------------------------------------
do_status() {
  echo "== কন্টেইনার =="; docker ps --format '{{.Names}}  {{.Status}}' | grep -E 'stalwart|roundcube'
  echo "== পোর্ট =="
  for p in 25 465 587 993; do
    timeout 3 bash -c "echo > /dev/tcp/${IP4}/$p" 2>/dev/null && ok "port $p খোলা" || warn "port $p বন্ধ"
  done
  timeout 6 bash -c 'echo > /dev/tcp/gmail-smtp-in.l.google.com/25' 2>/dev/null \
    && ok "বাইরে মেইল পাঠানো যায় (outbound 25)" || warn "outbound 25 বন্ধ মনে হচ্ছে"
  echo "== DNS =="
  for h in "$MAILHOST" "$ADMINHOST"; do echo "$h A: $(dig +short A "$h" | tr '\n' ' ')"; done
  for d in "${DOMAINS[@]}"; do echo "$d MX: $(dig +short MX "$d" | tr '\n' ' ')"; done
  echo "PTR: $(dig +short -x "$IP4")"
}

do_check() {
  do_status
  echo "== config.json =="; [ -s "$BASE/etc/config.json" ] && ok "আছে (উইজার্ড শেষ)" || warn "নেই (উইজার্ড বাকি)"
  echo "== Stalwart লগ (শেষ ১২ লাইন) =="
  docker logs stalwart 2>&1 | grep -viE "password" | tail -12 | cut -c1-160
  curl -s -o /dev/null -w "webmail লোকাল HTTP %{http_code}\n" http://127.0.0.1:8888/
}

# ---------------------------------------------------------------------
do_migrate() { # copy all old mail from another IMAP server into Stalwart
  local src="${2:-199.188.206.41}" user p1 p2 d
  read -rp "ইমেইল ঠিকানা (যেমন info@aho.bd): " user
  [[ "$user" == *@*.* ]] || die "ঠিকানা ঠিক নয়"
  read -rsp "পুরনো সার্ভারে ($src) এই ঠিকানার পাসওয়ার্ড: " p1; echo
  read -rsp "নতুন সার্ভারে এই ঠিকানার পাসওয়ার্ড (অ্যাডমিন প্যানেলে যেটা দিয়েছেন): " p2; echo
  d="$(mktemp -d)"; chmod 700 "$d"
  printf '%s' "$p1" > "$d/p1"; printf '%s' "$p2" > "$d/p2"; chmod 644 "$d"/p1 "$d"/p2
  echo "কপি শুরু হচ্ছে — মেইল বেশি হলে কয়েক মিনিট লাগতে পারে..."
  docker run --rm -v "$d:/pw:ro" gilleslamiral/imapsync imapsync \
    --host1 "$src" --port1 993 --ssl1 --sslargs1 SSL_verify_mode=0 --user1 "$user" --passfile1 /pw/p1 \
    --host2 "$IP4" --port2 993 --ssl2 --sslargs2 SSL_verify_mode=0 --user2 "$user" --passfile2 /pw/p2 \
    --automap --syncinternaldates --nolog --noreleasecheck 2>&1 | grep -E 'Host1: .*(folders|messages)|Host2: .*(folders|messages)|Messages transferred|Messages skipped|Total bytes transferred|Detected [0-9]+ errors|failure|Exiting with return value'
  local rc=${PIPESTATUS[0]}
  rm -rf "$d"
  [ "$rc" = 0 ] && ok "$user — সব মেইল কপি হয়েছে" || warn "$user — কিছু সমস্যা হয়েছে (রিটার্ন কোড $rc), স্ক্রিনশট Claude কে দিন"
}

case "${1:-install}" in
  install) do_install ;;
  perms)   fix_perms ;;
  setpass) do_setpass ;;
  finish)  do_finish ;;
  certs)   do_certs ;;
  status)  do_status ;;
  check)   do_check ;;
  migrate) do_migrate "$@" ;;
  share)   python3 "$(dirname "$0")/share.py" "$IP4" ;;
  *) echo "Usage: $0 install|finish|certs|status|check" ;;
esac
