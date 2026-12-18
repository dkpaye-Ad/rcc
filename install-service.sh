#!/bin/bash
# Installe le service systemd (demarrage automatique). Usage : sudo ./install-service.sh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
HOST="${HOST:-127.0.0.1}"
SERVICE_USER="${SERVICE_USER:-${SUDO_USER:-$(id -un)}}"
cat > /etc/systemd/system/contrisson.service <<UNIT
[Unit]
Description=Contrisson
After=network.target

[Service]
User=$SERVICE_USER
WorkingDirectory=$DIR
ExecStart=$NODE $DIR/server.js
Restart=always
Environment=PORT=7677
Environment=HOST=$HOST

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable contrisson
systemctl restart contrisson
echo "Service demarre sur le port 7677"
