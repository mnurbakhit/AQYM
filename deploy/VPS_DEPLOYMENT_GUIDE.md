# A2U AI Workflow Automation Platform — Бодит VPS Байрлуулалт ба Аюулгүй Байдлын Удирдамж

Энэхүү удирдамж нь **DATACOM / Linode VPS V3 (`mail.gorgas.mn`, AlmaLinux 8.10, 6 vCPU AMD EPYC, 16 GB RAM, 320 GB SSD, Podman 4.9.4, Apache 2.4.37)** сервер дээр одоо ажиллаж байгаа системүүдэд (GORGAS, SmartPro ERP, HURD Academy, MystoBox, Webmin, host DBs, Apache vhosts/mTLS/SSL certs) **ЯМАР Ч НӨЛӨӨ ҮЗҮҮЛЭХГҮЙГЭЭР** A2U платформыг бүрэн тусгаарлагдсан орчинд (`/opt/a2u/`, `a2u-net`, `127.0.0.1:3100`) GitHub-аас татаж шууд ажиллуулах албан ёсны заавар юм.

---

## 1. Түргэн эхлүүлэх (GitHub-аас татаж 3 алхмаар ажиллуулах)

```bash
# 1. Phase 01: Зөвхөн унших (read-only) серверийн бүрэн аудит хийх
sudo mkdir -p /opt/a2u && sudo chown $USER:$USER /opt/a2u
git clone <YOUR_GITHUB_REPO_URL> /opt/a2u
cd /opt/a2u
sudo bash deploy/scripts/01-audit.sh

# 2. A2U тусгаарлагдсан стек суулгах (нууц түлхүүр автоматаар үүснэ, 127.0.0.1:3100)
bash deploy/scripts/install.sh

# 3. .env файлдаа AI болон домэйн тохиргоогоо оруулаад дахин ачаалах
nano /opt/a2u/.env
podman-compose -f /opt/a2u/deploy/podman-compose.yml up -d
```

> **Аюулгүй байдлын баталгаа**: `install.sh` нь зөвхөн `/opt/a2u/` хавтас болон `a2u-net` дотоод сүлжээнд ажиллана. GORGAS, SmartPro ERP, HURD Academy, MystoBox болон одоогийн Apache/DB/Podman орчинд огт хүрэхгүй.

---

## 2. Тусгаарлагдсан Контейнер Архитектур (`a2u-net`)

| Контейнер | Image | Сүлжээ / Порт | Нөөцийн хязгаар | Үүрэг |
|---|---|---|---|---|
| `a2u-app` | `a2u-platform:<tag>` (Node 24 Alpine, non-root `a2u`) | `127.0.0.1:3100` (нийтэд нээгдэхгүй) | 2.0 vCPU · 1536 MB | A2U Web UI, REST API, Auth, Webhook, AI Waterfall |
| `a2u-worker` | `a2u-platform:<tag>` | Зөвхөн `a2u-net` | 1.0 vCPU · 768 MB | Арын боловсруулалт ба эрүүл мэндийн хяналт |
| `a2u-scheduler` | `a2u-platform:<tag>` | Зөвхөн `a2u-net` | 0.5 vCPU · 384 MB | Нийтэлсэн Schedule Trigger урсгалуудын хуваарь |
| `a2u-postgres` | `postgres:17-alpine` | Зөвхөн `a2u-net` (порт нийтэд ХААЛТТАЙ) | 1.5 vCPU · 1536 MB | A2U тусгай өгөгдлийн сан |
| `a2u-redis` | `redis:7-alpine` (`requirepass`, AOF+RDB, `noeviction`) | Зөвхөн `a2u-net` (порт нийтэд ХААЛТТАЙ) | 0.75 vCPU · 640 MB | Queue, кэш, rate-limit, session |

Бүх контейнер `no-new-privileges:true` болон `cap_drop: [ALL]` хамгаалалттай.

---

## 3. Apache 2.4 Reverse Proxy ба HTTPS холбох (Phase 05 & 07)

Одоогийн vhost файлуудыг өөрчлөхгүйгээр зөвхөн шинэ файл үүсгэнэ:

```bash
# 1. Шинэ Let's Encrypt гэрчилгээ авах (ж.нь staging.a2u.mn эсвэл a2u.mn)
sudo certbot certonly --webroot -w /var/www/html -d staging.a2u.mn

# 2. A2U vhost хуулах
sudo cp /opt/a2u/deploy/apache/a2u-staging.conf.example /etc/httpd/conf.d/a2u.conf
sudo nano /etc/httpd/conf.d/a2u.conf   # домэйн нэрээ тохируулна

# 3. Синтакс шалгаад (configtest) зөвхөн reload хийх (restart биш!)
sudo apachectl configtest
sudo systemctl reload httpd
```

---

## 4. Systemd Автомат Асаалт (Reboot дараа автоматаар ажиллах)

```bash
sudo cp /opt/a2u/deploy/systemd/a2u.service /etc/systemd/system/a2u.service
sudo systemctl daemon-reload
sudo systemctl enable a2u.service
sudo systemctl status a2u.service
```

---

## 5. Шинэчлэлт, Нөөцлөлт, Сэргээлт ба Rollback (Phase 09 & 11)

- **Аюулгүй шинэчлэлт (pre-update backup + healthcheck + авто-rollback)**:
  ```bash
  bash /opt/a2u/deploy/scripts/update.sh
  ```
- **Шифрлэгдсэн нөөцлөлт (PostgreSQL 17 + Redis + App Data + `.env`, AES-256 + SHA-256)**:
  ```bash
  bash /opt/a2u/deploy/scripts/backup.sh
  ```
  Өдөр бүрийн 03:30-д автоматаар нөөцлөх Cron жишээ:
  ```cron
  30 3 * * * /usr/bin/bash /opt/a2u/deploy/scripts/backup.sh >> /opt/a2u/logs/backup.log 2>&1
  ```
- **Сэргээлт (Restore test)**:
  ```bash
  bash /opt/a2u/deploy/scripts/restore.sh /opt/a2u/backups/daily/a2u-backup-YYYYMMDD-HHMMSS.tar.gz.enc
  ```
- **Шуурхай буцаах (Rollback)**:
  ```bash
  bash /opt/a2u/deploy/scripts/rollback.sh v1.0.0
  ```

---

## 6. Серверийн Аюулгүй Байдлын Төлөвлөгөө (12 Үе Шатны Хяналтын Хуудас)

1. **Phase 01 — Read-Only Audit**: `sudo bash deploy/scripts/01-audit.sh` ажиллуулж порт, санах ой, диск, firewall, SSL, Bacula/Dovecot төлөвийг баталгаажуулна.
2. **Phase 02 — Hardening**: Firewalld дээр зөвхөн 80/443 (SSH/Webmin-ийг Tailscale эсвэл итгэмжлэгдсэн IP-аар хязгаарлах), Fail2ban SSH/Apache jail шалгах, Auditd хяналт, Swap-ийг 512 MB-аас 4 GB болгох (approval-тай).
3. **Phase 03 — Swap & Maintenance**: `fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile` (зөвхөн батлагдсан цонхоор), `dnf check-update --security`.
4. **Phase 04 — Isolated Stack**: `bash deploy/scripts/install.sh` ашиглан `a2u-net`, `a2u-postgres`, `a2u-redis`, `a2u-app`, `a2u-worker`, `a2u-scheduler` үүсгэнэ.
5. **Phase 05 — Apache & TLS**: `/etc/httpd/conf.d/a2u.conf` + `apachectl configtest` + `systemctl reload httpd`.
6. **Phase 06 — Runtime Hardening**: `A2U_ENCRYPTION_KEY` (AES-256-GCM), `A2U_STRICT_SECURITY_HEADERS=true`, non-root container, SSRF хамгаалалт идэвхтэй.
7. **Phase 07 — Staging Deploy**: `staging.a2u.mn` дээр `/api/health` болон `/api/ready` шалгана.
8. **Phase 08 — Multi-AI & Monitoring**: `.env`-д `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `CEREBRAS_API_KEY`, `COHERE_API_KEY` оруулж өдрийн free-tier waterfall ажиллуулна.
9. **Phase 09 — Encrypted Backup & Restore Drill**: `backup.sh` + `restore.sh` тест хийнэ (7 өдөр / 4 долоо хоног / 3 сар).
10. **Phase 10 — Security & Load Test**: Health, webhook, auth rate limit, TLS зэрэглэлийг шалгана.
11. **Phase 11 — Production Cutover**: `a2u.mn` DNS шилжүүлэлт + Let's Encrypt production гэрчилгээ.
12. **Phase 12 — Post-Deployment & Existing Systems Check**: GORGAS, SmartPro ERP, HURD Academy, MystoBox, Webmin хэвийн ажиллаж байгааг шалгана.

---

## 7. Эрүүл мэндийн цэгүүд (Health & Readiness)

- `GET http://127.0.0.1:3100/api/health` — Liveness, uptime, memory, encryption status, free AI pool count.
- `GET http://127.0.0.1:3100/api/ready` — Readiness probe (storage & server ready).
