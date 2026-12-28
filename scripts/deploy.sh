#!/usr/bin/env bash
# Локальный деплой Federinho на VDS:
#   1) тесты + сборка клиента и сервера локально (сломанное не уедет)
#   2) включаем баннер обслуживания на сервере
#   3) заливаем релиз и переключаем симлинк, рестартуем сервис, проверяем /api/health
#   4) снимаем баннер (или оставляем, если деплой упал — тогда видно, что что-то не так)
set -euo pipefail

cd "$(dirname "$0")/.."

VDS_HOST="${VDS_HOST:-deploy@194.87.232.57}"
VDS_KEY="${VDS_KEY:-$HOME/.ssh/federinho_deploy_auto}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=10 -i "$VDS_KEY")
SSH=(ssh "${SSH_OPTS[@]}" "$VDS_HOST")
RSYNC=(rsync -az --delete -e "ssh ${SSH_OPTS[*]}")
TS="$(date +%Y%m%d-%H%M%S)"
BASE=/opt/federinho

echo "== 1/5 Тесты =="
npm run test

echo "== 2/5 Сборка клиента и сервера =="
npm run build
npm run build:server

echo "== 3/5 Готовим сервер и включаем баннер обслуживания =="
"${SSH[@]}" "mkdir -p $BASE/releases/$TS/public $BASE/releases/$TS/server && touch $BASE/shared/maintenance.on"
cleanup_flag() {
  "${SSH[@]}" "rm -f $BASE/shared/maintenance.on" >/dev/null 2>&1 || true
}

echo "== 4/5 Заливаем релиз $TS =="
if ! "${RSYNC[@]}" dist/ "$VDS_HOST:$BASE/releases/$TS/public/" \
  || ! "${RSYNC[@]}" --delete dist-server/index.cjs "$VDS_HOST:$BASE/releases/$TS/server/" \
  || ! "${RSYNC[@]}" server/admin.html "$VDS_HOST:$BASE/releases/$TS/server/" \
  || ! "${RSYNC[@]}" scripts/deploy-remote.sh "$VDS_HOST:$BASE/deploy-remote.sh"; then
  cleanup_flag
  echo "Ошибка загрузки файлов — баннер снят, прод не тронут." >&2
  exit 1
fi

echo "== 5/5 Переключаем и проверяем =="
if "${SSH[@]}" "chmod +x $BASE/deploy-remote.sh && bash $BASE/deploy-remote.sh $TS"; then
  cleanup_flag
  "${SSH[@]}" "curl -fsS http://127.0.0.1:5190/api/health; echo"
  echo "Готово: http://${VDS_HOST#*@}/  (админка: /admin)"
  if [ -f RELEASE_NOTES.md ]; then
    echo "== Анонс для игроков (RELEASE_NOTES.md) =="
    sed -n '1,14p' RELEASE_NOTES.md
  fi
else
  echo "Деплой не удался — предыдущий релиз восстановлен, баннер обслуживания оставлен включённым (сними вручную после проверки)." >&2
  exit 1
fi
