# Деплой Federinho на VDS

## Сервер (текущий: 1 vCPU 2.2 ГГц, 512 МБ RAM, 10 ГБ HDD, 1 IP, SSH)

512 МБ RAM — очень мало для Node + PostgreSQL + Nginx одновременно, поэтому:
- ОС: рекомендуется **Debian 12 (bookworm)** — самая лёгкая и стабильная для 512 МБ RAM (поддержка до 2028). Ubuntu 22.04 LTS тоже подойдёт, но тяжелее.
- Обязательно создать **swap 1 ГБ**:
  ```bash
  sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- PostgreSQL настроить экономно: `shared_buffers = 48MB`, `max_connections = 20`, `work_mem = 2MB`.
- Node-процесс один (systemd или PM2, `--max-old-space-size=220`), без сборки на сервере:
  **сборка (`npm run build`) делается локально/в CI**, на сервер уезжают готовые `dist/` и собранный сервер.
- Nginx: отдаёт статику клиента, `/api/` проксирует на Node, HTTPS через Let's Encrypt (certbot).
- 10 ГБ диска хватает; бэкап Postgres — `pg_dump` по cron в `/var/backups/federinho/` (хранить 7 дней).

## Как обновлять игру (рекомендуемый цикл)

1. Локально: ветка версии (`v0.x`) → правки → `npm run test` → `npm run build` → коммит `v0.x: ...` → пуш в GitHub.
2. На VDS — скрипт `deploy.sh` (запускается по SSH):
   - включить режим обслуживания (см. ниже);
   - скачать свежий релиз из git (или распаковать заранее собранный архив);
   - `npm ci --omit=dev` для сервера, применить миграции БД;
   - переключить симлинк `current -> releases/<дата>`;
   - перезапустить сервис, проверить `/api/health`;
   - выключить режим обслуживания.
3. Клиенты при открытии получают свежую версию; для тех, кто уже в игре — предложить обновиться (проверка версии через `/api/health` раз в минуту).

Релизы держать в `/opt/federinho/releases/<timestamp>/`, симлинк `/opt/federinho/current` переключать атомарно (`ln -sfn ... current.tmp && mv -Tf current.tmp current`). Откат — вернуть симлинк на предыдущий релиз.

## Временный баннер «Мы обновляемся»

Проще всего на уровне Nginx через флаг-файл:
```nginx
# в server { ... }
if (-f /var/www/federinho/maintenance.on) { return 503; }
error_page 503 /maintenance.html;
location = /maintenance.html { root /var/www/federinho; internal; }
```
- `deploy.sh` в начале: `touch /var/www/federinho/maintenance.on`, в конце: `rm -f .../maintenance.on`.
- `/var/www/federinho/maintenance.html` — лёгкая страница с логотипом, текстом «Мы обновляем игру, вернёмся через минуту» и авто-обновлением (`<meta http-equiv="refresh" content="10">`).
- Так баннер видят все, кто зашёл во время обновления, а после снятия флага страница сама перезагрузится в игру.
- Для уже открытой вкладки (SPA) — раз в минуту запрашивать `/api/health`; если `maintenance: true` или версия изменилась — показать оверлей «Обновляемся…» и перезагрузить страницу после снятия флага.

## Безопасность

- `.env` только на сервере (не в git): `DATABASE_URL`, `ADMIN_TOKEN`, `PORT`.
- Файрвол: открыть только 22, 80, 443 (`ufw`).
- Админка — отдельный путь/поддомен с токеном (в v0.3 — минимальная сводка только для чтения).

## Админка (пароль)

- Пароль администратора хранится в таблице `admins` только как scrypt-хэш с солью.
- `ADMIN_PASSWORD` в `.env` нужен только для первого запуска (создание админа). После этого строку можно удалить из `.env`.
- Сменить пароль / создать админа: `npm run admin:pass -- admin 'новый-длинный-пароль'` (старые сессии сбрасываются).
- На сервере `.env` с правами `600`, владелец — сервисный пользователь; в git не попадает.

## Текущий деплой (сделано)

- Сервер: Debian 12 (bookworm), IP `194.87.232.57`, пользователь `deploy` (sudo), вход по ключу `~/.ssh/federinho_deploy_auto` (без passphrase; ключ `federinho_deploy` — с passphrase, для ручного входа).
- Установлено: Node.js 18, PostgreSQL 15 (БД `federinho`, пользователь `federinho`, экономные настройки), Nginx, rsync, curl; swap 1 ГБ; ufw (22/80/443).
- Каталог: `/opt/federinho/{releases,shared,current}`; `.env` — `/opt/federinho/shared/.env` (600); systemd-сервис `federinho` (порт 5190, MemoryMax 220M); админ-пароль в БД хранится scrypt-хэшем, строка `ADMIN_PASSWORD` после первого запуска удалена из `.env`.
- Nginx: статика из `current/public`, `/api/` и `/admin` → 127.0.0.1:5190; при наличии `/opt/federinho/shared/maintenance.on` отдаётся страница обслуживания (и 503 для `/api`).
- Деплой: локально `./scripts/deploy.sh` — тесты → сборка клиента и серверного бандла (`esbuild`, без npm на сервере) → включение баннера → rsync релиза → переключение симлинка `current` и рестарт → проверка `/api/health` → снятие баннера. Старые релизы (до 5) чистятся.
- Локальные данные доступа: `~/.federinho_vds_creds` (600) — URL админки, логин/пароль админа, пароль БД. В git не коммитится.
- HTTPS/домен: пока нет домена — доступ по IP/http; при появлении домена добавить certbot + `COOKIE_SECURE=1`.
