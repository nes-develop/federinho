#!/usr/bin/env bash
# Запускается НА СЕРВЕРЕ после того, как новый релиз загружен в /opt/federinho/releases/<name>.
set -euo pipefail

REL_NAME="${1:?usage: deploy-remote.sh <release-name>}"
BASE=/opt/federinho
REL="$BASE/releases/$REL_NAME"

if [ ! -f "$REL/server/index.cjs" ] || [ ! -f "$REL/public/index.html" ]; then
  echo "Релиз $REL_NAME неполный" >&2
  exit 1
fi

PREV="$(readlink -f "$BASE/current" 2>/dev/null || true)"
ln -sfn "$REL" "$BASE/current.new"
mv -Tf "$BASE/current.new" "$BASE/current"

sudo systemctl restart federinho

ok=0
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:5190/api/health >/dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done

if [ "$ok" != "1" ]; then
  echo "Проверка /api/health не прошла — откатываемся на предыдущий релиз!" >&2
  sudo journalctl -u federinho -n 20 --no-pager >&2 || true
  if [ -n "$PREV" ] && [ "$PREV" != "$REL" ] && [ -d "$PREV" ]; then
    ln -sfn "$PREV" "$BASE/current.new"
    mv -Tf "$BASE/current.new" "$BASE/current"
    sudo systemctl restart federinho
  fi
  exit 1
fi

# Оставляем 5 последних релизов
ls -1dt "$BASE"/releases/* 2>/dev/null | tail -n +6 | xargs -r rm -rf

echo "OK: задеплоен $REL_NAME"
