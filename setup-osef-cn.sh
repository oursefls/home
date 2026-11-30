#!/usr/bin/env bash
# osef.cn 一键配置：Python 服务 + nginx 反向代理 + Let's Encrypt HTTPS。
# 在解压后的 osef 目录中以 root 执行，可重复运行：
#   sudo bash setup-osef-cn.sh
#   sudo EMAIL=你的真实邮箱 bash setup-osef-cn.sh
# 可选变量：DOMAIN=osef.cn INCLUDE_WWW=1 APP_PORT=8000 SKIP_DNS_CHECK=0
set -euo pipefail

DOMAIN="${DOMAIN:-osef.cn}"
INCLUDE_WWW="${INCLUDE_WWW:-1}"
APP_PORT="${APP_PORT:-8000}"
EMAIL="${EMAIL:-}"
SKIP_DNS_CHECK="${SKIP_DNS_CHECK:-0}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVICE_NAME="osef"
APP_USER="osef"

log() { printf '\n[osef] %s\n' "$*"; }
die() { printf '\n[osef][ERROR] %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "请使用 sudo 或 root 运行。"
[[ -f "$APP_DIR/server.py" ]] || die "未找到 $APP_DIR/server.py，请在解压后的 osef 目录运行。"
command -v systemctl >/dev/null 2>&1 || die "此脚本需要 systemd。"

log "安装 nginx、Certbot 和 Python 3"
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y nginx certbot python3-certbot-nginx python3 curl
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y epel-release || true
  dnf install -y nginx certbot python3-certbot-nginx python3 curl
elif command -v yum >/dev/null 2>&1; then
  yum install -y epel-release || true
  yum install -y nginx certbot python3-certbot-nginx python3 curl
else
  die "未识别系统包管理器。当前支持 apt-get、dnf、yum；请提供发行版信息后手动配置。"
fi

PYTHON_BIN="$(command -v python3)"
NOLOGIN_SHELL="$(command -v nologin || true)"
NOLOGIN_SHELL="${NOLOGIN_SHELL:-/sbin/nologin}"
if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$APP_DIR" --shell "$NOLOGIN_SHELL" "$APP_USER"
fi
mkdir -p "$APP_DIR/data/uploads"
chown -R "$APP_USER:$APP_USER" "$APP_DIR/data"

log "配置 systemd 服务（应用仅监听 127.0.0.1:$APP_PORT）"
cat > "/etc/systemd/system/$SERVICE_NAME.service" <<EOF
[Unit]
Description=osef blog
After=network.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
Environment=OSEF_HOST=127.0.0.1
Environment=OSEF_PORT=$APP_PORT
ExecStart=$PYTHON_BIN $APP_DIR/server.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$SERVICE_NAME"
systemctl restart "$SERVICE_NAME"

app_ready=0
for _ in {1..15}; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$APP_PORT/api/session" >/dev/null; then
    app_ready=1
    break
  fi
  sleep 1
done
if [[ $app_ready -ne 1 ]]; then
  systemctl status "$SERVICE_NAME" --no-pager || true
  die "应用未正常启动，请查看：journalctl -u $SERVICE_NAME -n 100"
fi

DOMAINS="$DOMAIN"
CERT_DOMAIN_ARGS=(-d "$DOMAIN")
if [[ "$INCLUDE_WWW" == "1" ]]; then
  DOMAINS="$DOMAIN www.$DOMAIN"
  CERT_DOMAIN_ARGS+=(-d "www.$DOMAIN")
fi

if [[ -d /etc/nginx/sites-available ]]; then
  NGINX_CONF="/etc/nginx/sites-available/$SERVICE_NAME"
  NGINX_ENABLED="/etc/nginx/sites-enabled/$SERVICE_NAME"
else
  NGINX_CONF="/etc/nginx/conf.d/$SERVICE_NAME.conf"
  NGINX_ENABLED=""
fi

log "写入 nginx 反向代理配置：$DOMAINS"
if [[ -f "$NGINX_CONF" ]]; then
  cp -a "$NGINX_CONF" "$NGINX_CONF.bak.$(date +%Y%m%d%H%M%S)"
fi
cat > "$NGINX_CONF" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAINS;

    client_max_body_size 20m;

    access_log /var/log/nginx/osef.access.log;
    error_log /var/log/nginx/osef.error.log;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 10s;
        proxy_read_timeout 60s;
    }
}
EOF
if [[ -n "$NGINX_ENABLED" ]]; then
  ln -sfn "$NGINX_CONF" "$NGINX_ENABLED"
fi
nginx -t
systemctl enable nginx
systemctl restart nginx

# 只在防火墙已经启用时添加规则，不擅自启用防火墙或修改 SSH 规则。
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q '^Status: active'; then
  ufw allow 'Nginx Full'
fi
if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state 2>/dev/null | grep -q '^running'; then
  firewall-cmd --permanent --add-service=http
  firewall-cmd --permanent --add-service=https
  firewall-cmd --reload
fi

log "检查 DNS 是否指向本服务器"
PUBLIC_IP="$(curl -4 -fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)"
dns_ok=1
if [[ "$SKIP_DNS_CHECK" == "1" ]]; then
  log "SKIP_DNS_CHECK=1，跳过 DNS 比对。"
elif [[ -z "$PUBLIC_IP" ]]; then
  dns_ok=0
  log "无法获取本机公网 IP，暂不申请证书。"
else
  log "本机公网 IPv4：$PUBLIC_IP"
  check_domain() {
    local name="$1"
    local ips
    ips="$(getent ahostsv4 "$name" 2>/dev/null | awk '{print $1}' | sort -u || true)"
    if [[ -z "$ips" ]]; then
      log "$name 没有可用的 A 记录。"
      dns_ok=0
    elif ! grep -Fxq "$PUBLIC_IP" <<<"$ips"; then
      log "$name 当前解析为：$(tr '\n' ' ' <<<"$ips")，未指向本机。"
      dns_ok=0
    else
      log "$name DNS 检查通过。"
    fi
  }
  check_domain "$DOMAIN"
  if [[ "$INCLUDE_WWW" == "1" ]]; then
    check_domain "www.$DOMAIN"
  fi
fi

if [[ $dns_ok -ne 1 ]]; then
  log "HTTP 反向代理已配置，但暂不申请证书。请修正 DNS，并在云安全组开放 80/443 后重新运行："
  printf '  sudo EMAIL=你的真实邮箱 bash %s/setup-osef-cn.sh\n' "$APP_DIR"
  printf '  若暂时不启用 www：sudo EMAIL=你的真实邮箱 INCLUDE_WWW=0 bash %s/setup-osef-cn.sh\n' "$APP_DIR"
  exit 0
fi

if [[ -z "$EMAIL" ]]; then
  log "DNS 检查通过。为接收证书到期通知，请提供真实邮箱完成签发："
  printf '  sudo EMAIL=你的真实邮箱 bash %s/setup-osef-cn.sh\n' "$APP_DIR"
  exit 0
fi

log "申请 Let's Encrypt 证书并配置 HTTP 自动跳转 HTTPS"
if ! certbot --nginx --non-interactive --agree-tos --email "$EMAIL" \
  --keep-until-expiring --redirect "${CERT_DOMAIN_ARGS[@]}"; then
  die "Certbot 签发失败。HTTP 反代仍可使用；请检查 DNS、80/443 端口和上面的错误信息。"
fi
systemctl enable certbot.timer 2>/dev/null || true
systemctl start certbot.timer 2>/dev/null || true
systemctl reload nginx

log "配置完成"
printf '  HTTPS: https://%s\n' "$DOMAIN"
printf '  应用状态: systemctl status %s\n' "$SERVICE_NAME"
printf '  应用日志: journalctl -u %s -f\n' "$SERVICE_NAME"
printf '  证书状态: certbot certificates\n'
printf '  续期测试: certbot renew --dry-run\n'
