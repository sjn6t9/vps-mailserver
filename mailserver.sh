#!/usr/bin/env bash
# =====================================================================
#  Self-hosted mail server for: mamandmam.bd, aho.bd, sjn.bd, alhaqqint.com
#  VPS: 201.18.199.223 (Ubuntu 24.04)  — mail host: mail.mamandmam.bd
#
#  Stalwart Mail Server (SMTP/IMAP, spam filter, DKIM, admin panel)
#  + Roundcube webmail (Gmail-style inbox: send / receive / reply)
#  Both run in Docker. The existing Caddy web server keeps serving the
#  websites; this script only ADDS one file (/etc/caddy/mail.caddy) and
#  one "import" line to the Caddyfile. A backup of the Caddyfile is kept.
#
#  Usage:
#    bash mailserver.sh install   # step 1: install everything
#    bash mailserver.sh dns       # print the DNS records to add
#    bash mailserver.sh ssl       # step 2 (after DNS works): SSL for SMTP/IMAP
#    bash mailserver.sh status    # health check
# =====================================================================
set -uo pipefail

IP4="201.18.199.223"
MAILHOST="mail.mamandmam.bd"
ADMINHOST="mailadmin.mamandmam.bd"
DOMAINS=(mamandmam.bd aho.bd sjn.bd alhaqqint.com)
BASE="/opt/mailserver"
CRED="/root/mailserver-credentials.txt"
MAILCADDY="/etc/caddy/mail.caddy"

G='\033[1;32m'; Y='\033[1;33m'; R='\033[1;31m'; N='\033[0m'
ok()   { echo -e "${G}[OK]${N} $*"; }
warn() { echo -e "${Y}[!]${N} $*"; }
die()  { echo -e "${R}[X]${N} $*"; exit 1; }

[ "$(id -u)" = 0 ] || die "root হিসেবে চালান"

webmail_hosts() { local s=""; for d in "${DOMAINS[@]}"; do s+="mail.$d, "; done; echo "${s%, }"; }

admin_pass() { grep -oP '^ADMIN_PASS=\K.*' "$CRED" 2>/dev/null; }

api() { # api METHOD PATH [JSON]
  local p; p="$(admin_pass)"
  if [ -n "${3:-}" ]; then
    curl -s -u "admin:$p" -X "$1" -H 'Content-Type: application/json' \
      "http://127.0.0.1:8080/api$2" -d "$3"
  else
    curl -s -u "admin:$p" -X "$1" "http://127.0.0.1:8080/api$2"
  fi
}

# Find the Caddyfile and Caddy's data folder from the running process
caddy_pid()  { pgrep -xo caddy; }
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

# ---------------------------------------------------------------------
do_install() {
  echo "== 1. পরীক্ষা =="
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates dnsutils jq >/dev/null

  local pid CF CDATA
  pid="$(caddy_pid)" || {
    ss -ltnp | grep -E ':(80|443)\s'
    die "Caddy চলছে না। স্ক্রিনশট Claude কে দিন।"
  }
  if grep -qE 'docker|containerd' "/proc/$pid/cgroup" 2>/dev/null; then
    die "Caddy Docker এর ভেতরে চলছে — এই স্ক্রিপ্ট সেটা সাপোর্ট করে না। স্ক্রিনশট Claude কে দিন।"
  fi
  CF="$(caddyfile)"
  [ -f "$CF" ] || die "Caddyfile পাওয়া যায়নি ($CF)। স্ক্রিনশট Claude কে দিন।"
  case "$CF" in *.json) die "Caddy JSON কনফিগ ব্যবহার করছে ($CF)। স্ক্রিনশট Claude কে দিন।";; esac
  CDATA="$(caddy_data)"
  ok "Caddy আছে — কনফিগ: $CF"
  ok "Caddy ডেটা ফোল্ডার: $CDATA"
  mkdir -p "$CDATA"

  # Something else already on port 25 (e.g. old postfix for OTP mails)?
  if ss -ltn | grep -qE '(0\.0\.0\.0|\*|\[::\]):25\s'; then
    if systemctl is-active --quiet postfix; then
      warn "পুরনো postfix পাওয়া গেছে — এটাকে শুধু লোকাল (127.0.0.1) করে দিচ্ছি,"
      warn "যাতে ওয়েবসাইটগুলোর OTP মেইল আগের মতোই যায়।"
      postconf -e 'inet_interfaces = loopback-only'
      systemctl restart postfix
    else
      ss -ltnp | grep ':25 '
      die "port 25 অন্য কিছু ব্যবহার করছে। স্ক্রিনশট Claude কে দিন।"
    fi
  fi
  ok "port 25 ফাঁকা"

  echo "== 2. Docker =="
  if ! command -v docker >/dev/null; then
    curl -fsSL https://get.docker.com | sh >/dev/null || die "Docker ইনস্টল হয়নি"
  fi
  systemctl enable --now docker >/dev/null 2>&1
  ok "Docker চালু"

  echo "== 3. Stalwart + Roundcube =="
  mkdir -p "$BASE"/{stalwart,roundcube/config,roundcube/db}
  cat > "$BASE/roundcube/config/custom.inc.php" <<'PHP'
<?php
// Internal connection to Stalwart inside Docker network
$config['imap_host'] = 'ssl://stalwart:993';
$config['smtp_host'] = 'ssl://stalwart:465';
$config['smtp_user'] = '%u';
$config['smtp_pass'] = '%p';
$ssl = ['ssl' => ['verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true]];
$config['imap_conn_options'] = $ssl;
$config['smtp_conn_options'] = $ssl;
$config['product_name'] = 'Webmail';
$config['skin'] = 'elastic';
$config['login_autocomplete'] = 2;
$config['draft_autosave'] = 60;
$config['mime_param_folding'] = 0;
$config['create_default_folders'] = true;
$config['plugins'] = ['archive', 'zipdownload', 'markasjunk', 'managesieve', 'newmail_notifier', 'emoticons'];
$config['managesieve_host'] = 'tls://stalwart:4190';
$config['managesieve_conn_options'] = $ssl;
PHP

  cat > "$BASE/docker-compose.yml" <<YML
services:
  stalwart:
    image: stalwartlabs/stalwart:latest
    container_name: stalwart
    restart: unless-stopped
    hostname: ${MAILHOST}
    ports:
      - "${IP4}:25:25"
      - "${IP4}:465:465"
      - "${IP4}:587:587"
      - "${IP4}:993:993"
      - "${IP4}:143:143"
      - "${IP4}:4190:4190"
      - "127.0.0.1:8080:8080"
    volumes:
      - ./stalwart:/opt/stalwart
      - ${CDATA}:/caddy-data:ro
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
  (cd "$BASE" && docker compose up -d) || die "কন্টেইনার চালু হয়নি"

  echo "Stalwart চালু হওয়ার অপেক্ষা..."
  for i in $(seq 1 40); do
    curl -s -o /dev/null http://127.0.0.1:8080/login && break; sleep 3
  done
  PASS="$(docker logs stalwart 2>&1 | grep -oP "password '\K[^']+" | head -1)"
  if [ -n "$PASS" ] && [ ! -s "$CRED" ]; then
    umask 077
    printf 'ADMIN_USER=admin\nADMIN_PASS=%s\nADMIN_URL=https://%s\n' "$PASS" "$ADMINHOST" > "$CRED"
  fi
  [ -s "$CRED" ] && ok "অ্যাডমিন পাসওয়ার্ড সেভ হয়েছে: $CRED" \
                 || warn "অ্যাডমিন পাসওয়ার্ড পাওয়া যায়নি — 'docker logs stalwart' দেখুন"

  echo "== 4. ডোমেইন + DKIM =="
  api POST /settings "[{\"type\":\"insert\",\"prefix\":null,\"values\":[[\"server.hostname\",\"${MAILHOST}\"],[\"lookup.default.hostname\",\"${MAILHOST}\"]],\"assert_empty\":false}]" >/dev/null
  for d in "${DOMAINS[@]}"; do
    api POST /principal "{\"type\":\"domain\",\"name\":\"$d\",\"description\":\"$d\"}" >/dev/null
    api POST /dkim "{\"id\":null,\"algorithm\":\"Rsa\",\"domain\":\"$d\",\"selector\":null}" >/dev/null
    api POST /dkim "{\"id\":null,\"algorithm\":\"Ed25519\",\"domain\":\"$d\",\"selector\":null}" >/dev/null
    ok "ডোমেইন যোগ হয়েছে: $d"
  done
  api GET /reload >/dev/null

  echo "== 5. Caddy (শুধু নতুন mail.caddy ফাইল + import লাইন) =="
  mkdir -p "$(dirname "$MAILCADDY")"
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
	reverse_proxy 127.0.0.1:8080
}
CADDY
  local BK="${CF}.before-mail.$(date +%Y%m%d%H%M%S)"
  cp -a "$CF" "$BK"
  grep -qF "import $MAILCADDY" "$CF" || printf '\nimport %s\n' "$MAILCADDY" >> "$CF"
  if caddy validate --config "$CF" --adapter caddyfile >/tmp/caddy-validate.log 2>&1; then
    if systemctl is-active --quiet caddy; then systemctl reload caddy
    else caddy reload --config "$CF" --adapter caddyfile; fi
    ok "Caddy আপডেট হয়েছে (ব্যাকআপ: $BK)"
  else
    cp -a "$BK" "$CF"
    tail -5 /tmp/caddy-validate.log
    die "Caddy কনফিগে সমস্যা — আগের Caddyfile ফেরত দেওয়া হয়েছে। স্ক্রিনশট Claude কে দিন।"
  fi

  if ufw status 2>/dev/null | grep -q "Status: active"; then
    for p in 25 465 587 993 143 4190 80 443; do ufw allow "$p/tcp" >/dev/null; done
    ok "ufw পোর্ট খোলা হয়েছে"
  fi

  # Weekly restart so Stalwart picks up Caddy's renewed certificate
  echo "17 4 * * 1 root cd $BASE && docker compose restart stalwart >/dev/null 2>&1" > /etc/cron.d/stalwart-cert
  echo; ok "ইনস্টল শেষ।"; echo
  do_dns
  echo -e "${Y}পরের ধাপ:${N} উপরের DNS রেকর্ডগুলো বসানোর ১৫–৩০ মিনিট পর চালান:  bash $0 ssl"
}

# ---------------------------------------------------------------------
do_dns() {
  echo "================  DNS রেকর্ড  ================"
  echo "(প্রতিটা ডোমেইনের DNS প্যানেলে যোগ করুন। পুরনো MX ও SPF মুছে দিন।)"
  for d in "${DOMAINS[@]}"; do
    echo; echo "########  $d  ########"
    echo "A     mail                ${IP4}"
    [ "$d" = "mamandmam.bd" ] && echo "A     mailadmin           ${IP4}"
    echo "MX    @                   ${MAILHOST}   (priority 10)"
    echo "TXT   @                   v=spf1 mx a:${MAILHOST} ip4:${IP4} ~all"
    echo "TXT   _dmarc              v=DMARC1; p=none; rua=mailto:postmaster@$d"
    if [ -s "$CRED" ]; then
      api GET "/dns/records/$d" 2>/dev/null | jq -r '.data[]? |
        select(.type=="TXT" and (.name|test("_domainkey"))) |
        "TXT   \(.name|sub("\\.$";""))   \(.content)"' 2>/dev/null
    fi
  done
  echo; echo "==============================================="
}

# ---------------------------------------------------------------------
do_ssl() {
  local CDATA crt key
  CDATA="$(caddy_data)"
  echo "DNS যাচাই:"
  for h in "$MAILHOST" "$ADMINHOST" $(webmail_hosts | tr -d ','); do
    r="$(dig +short A "$h" | tail -1)"
    [ "$r" = "$IP4" ] && ok "$h → $r" || warn "$h → '${r:-কিছু না}' (এখনো ${IP4} না)"
  done
  echo "Caddy সার্টিফিকেট নিচ্ছে কিনা দেখছি..."
  curl -s -o /dev/null --max-time 20 "https://${MAILHOST}" || true
  for i in $(seq 1 20); do
    crt="$(find "$CDATA/certificates" -name "${MAILHOST}.crt" 2>/dev/null | head -1)"
    [ -n "$crt" ] && break; sleep 3
  done
  [ -n "$crt" ] || die "এখনো সার্টিফিকেট আসেনি — DNS ছড়ায়নি হয়তো। ১৫–৩০ মিনিট পরে আবার চালান।"
  key="${crt%.crt}.key"
  ok "সার্টিফিকেট পাওয়া গেছে: $crt"

  # Path as seen inside the Stalwart container
  crt="/caddy-data${crt#$CDATA}"; key="/caddy-data${key#$CDATA}"
  api POST /settings "[{\"type\":\"insert\",\"prefix\":\"certificate.caddy\",\"values\":[[\"cert\",\"%{file:${crt}}%\"],[\"private-key\",\"%{file:${key}}%\"],[\"default\",\"true\"]],\"assert_empty\":false}]" >/dev/null
  (cd "$BASE" && docker compose restart stalwart) >/dev/null
  ok "মেইল সার্ভারে (SMTP/IMAP) SSL লাগানো হয়েছে"
  do_status
}

# ---------------------------------------------------------------------
do_status() {
  echo "== কন্টেইনার =="; docker ps --format '{{.Names}}  {{.Status}}' | grep -E 'stalwart|roundcube'
  echo "== পোর্ট =="
  for p in 25 465 587 993; do
    timeout 3 bash -c "echo > /dev/tcp/${IP4}/$p" 2>/dev/null && ok "port $p খোলা" || warn "port $p বন্ধ"
  done
  echo "== বাইরে পাঠানো (port 25 outbound) =="
  timeout 6 bash -c 'echo > /dev/tcp/gmail-smtp-in.l.google.com/25' 2>/dev/null \
    && ok "Gmail এর সার্ভারে পৌঁছানো যায়" || warn "outbound 25 বন্ধ মনে হচ্ছে"
  echo "== DNS =="
  for d in "${DOMAINS[@]}"; do echo "$d MX: $(dig +short MX "$d" | tr '\n' ' ')"; done
  echo "PTR: $(dig +short -x "$IP4")"
  [ -s "$CRED" ] && echo "অ্যাডমিন লগইন তথ্য: cat $CRED"
}

# ---------------------------------------------------------------------
do_check() { # diagnostics, never prints the password
  echo "== কন্টেইনার =="; docker ps --format '{{.Names}}  {{.Status}}' | grep -E 'stalwart|roundcube'
  echo "== পাসওয়ার্ড ফাইল =="; [ -s "$CRED" ] && ok "আছে" || warn "নেই"
  echo "== Stalwart লগ (শেষ ১৫ লাইন) =="
  docker logs stalwart 2>&1 | grep -viE "password" | tail -15 | cut -c1-160
  echo "== API: লগইন =="
  curl -s -o /dev/null -w "HTTP %{http_code}\n" -u "admin:$(admin_pass)" "http://127.0.0.1:8080/api/principal?types=domain"
  echo "== API: ডোমেইন তালিকা =="
  api GET "/principal?types=domain" | cut -c1-300; echo
  echo "== API: DNS (mamandmam.bd) =="
  api GET "/dns/records/mamandmam.bd" | cut -c1-400; echo
  echo "== Webmail / Admin (লোকাল) =="
  curl -s -o /dev/null -w "webmail HTTP %{http_code}\n" http://127.0.0.1:8888/
  curl -s -o /dev/null -w "admin   HTTP %{http_code}\n" http://127.0.0.1:8080/login
}

case "${1:-install}" in
  install) do_install ;;
  check)   do_check ;;
  dns)     do_dns ;;
  ssl)     do_ssl ;;
  status)  do_status ;;
  *) echo "Usage: $0 install|dns|ssl|status" ;;
esac
