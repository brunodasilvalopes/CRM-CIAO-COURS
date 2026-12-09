#!/bin/sh
# Relance l'infra locale de Ciao Pro (à lancer depuis la racine du dépôt) : Docker, proxy /ch, tunnel ngrok.
set -e
cd "$(dirname "$0")"
orb start >/dev/null 2>&1 || true
docker compose -p ciao-infra up -d
pkill -f "node proxy.mjs" 2>/dev/null || true
pkill -f "ngrok start" 2>/dev/null || true
nohup node proxy.mjs > proxy.log 2>&1 &
nohup ngrok start --all --config "$HOME/Library/Application Support/ngrok/ngrok.yml" --config ngrok.yml --log stdout > ngrok.log 2>&1 &
sleep 8
curl -s https://ciao-pro.vercel.app/api/health; echo
