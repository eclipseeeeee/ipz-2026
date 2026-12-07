# Розгортання на VPS (Ubuntu 24.04, Caddy, systemd)

Замініть `ВАШ.duckdns.org` на свій домен, а `URL_РЕПОЗИТОРІЮ` на адресу репозиторію.

## 1. Підготовка

1. Створіть VPS з Ubuntu 24.04. Порти 22, 80 і 443 мають бути відкриті (у панелі провайдера, якщо є фаєрвол).
2. Створіть піддомен (наприклад, на duckdns.org) і вкажіть у ньому IP сервера. Перевірка: `ping ВАШ.duckdns.org`.
3. Підключіться: `ssh root@IP_СЕРВЕРА`.

## 2. Node.js 24, Caddy, git

```bash
apt update && apt install -y curl git caddy
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt install -y nodejs
node -v        # має бути v24 або новіше
```

## 3. Код і залежності

```bash
useradd --system --create-home --home-dir /opt/room3d room3d
git clone URL_РЕПОЗИТОРІЮ /opt/room3d/app
cd /opt/room3d/app/server
npm install --omit=dev
mkdir -p /var/lib/room3d && chown room3d:room3d /var/lib/room3d
chown -R room3d:room3d /opt/room3d
```

## 4. Служба systemd

Файл `/etc/systemd/system/room3d.service`:

```ini
[Unit]
Description=Kimnata 3D
After=network.target

[Service]
User=room3d
WorkingDirectory=/opt/room3d/app/server
Environment=PORT=3000
Environment=HOST=127.0.0.1
Environment=TRUST_PROXY=1
Environment=DB_FILE=/var/lib/room3d/app.db
ExecStart=/usr/bin/node src/index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now room3d
systemctl status room3d        # має бути active (running)
```

## 5. HTTPS через Caddy

Файл `/etc/caddy/Caddyfile` (замініть увесь вміст):

```
ВАШ.duckdns.org {
    reverse_proxy 127.0.0.1:3000
}
```

```bash
systemctl reload caddy
```

Відкрийте `https://ВАШ.duckdns.org`. Сертифікат Caddy отримає сам; це може тривати хвилину.

## 6. Обслуговування

- Оновлення: `cd /opt/room3d/app && git pull && systemctl restart room3d`.
- Журнал: `journalctl -u room3d -f`.
- Новий пароль користувача:
  `cd /opt/room3d/app/server && sudo -u room3d DB_FILE=/var/lib/room3d/app.db npm run reset-password -- user@example.com`.
- Резервна копія бази: скопіюйте `/var/lib/room3d/app.db` разом із файлами `app.db-wal` і `app.db-shm`, якщо вони є.

## Примітки

- `TRUST_PROXY=1` вмикайте лише за зворотним проксі; без проксі цей режим дозволяє підробити адресу клієнта й обійти ліміт спроб входу.
- Лічильники спроб входу зберігаються в пам'яті, тож запускайте один екземпляр.
