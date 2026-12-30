# AI Pharmacy Expiry Agent

A SaaS application that helps pharmacies in Somaliland track medicine expiry (at batch level), receive timely alerts, and reduce losses.

> **Important note:** This application **never states** that a medicine is safe or genuine. **A human confirms** every action that changes data. Expiry calculation is based on deterministic code (`server/expiry.js`), and the AI never calculates or invents dates, quantities, or prices.

---

## 1. Installation

You need:
- **Node.js 20+** (or 24)
- **MongoDB Community Server** running on your computer (`127.0.0.1:27017`)
- **Git** (optional)

Download / open the project folder, then install the dependencies:

```bash
npm --prefix server install
npm --prefix client install
```

---

## 2. Configuring `.env`

Copy `.env.example` and save it as `.env` in the project root:

```bash
cp .env.example .env
```

Windows PowerShell:
```powershell
Copy-Item .env.example .env
```

Fill in at least these values:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/pharmacy
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/pharmacy_test
JWT_SECRET=<enter-a-long-unpredictable-secret>

ADMIN_NAME=Admin
ADMIN_EMAIL=admin@pharmacy.so
ADMIN_PASSWORD=<strong-secret-at-least-8-characters>
```

Optional settings (the application works without them):
- **Email (SMTP):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. If left blank, the app displays **"Not configured"** and dashboard alerts still work.
- **AI Provider (`LLM_PROVIDER`):** Choose **`gemini`** (default) or **`claude`** (Anthropic API).
  - If `LLM_PROVIDER=gemini`: fill in `GEMINI_API_KEY` and `GEMINI_MODEL` (default: `gemini-3.5-flash-lite`).
  - If `LLM_PROVIDER=claude`: fill in `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` (for example: `claude-haiku-4-5`).
  - If the key is left blank, the daily summary, image scanning, and Kaaliye chat display **"Not configured"** and do not break alerts or standard forms. If a rate limit (`429`) or overload (`503`/`529`) occurs, Kaaliye shows distinct fallback messages. API keys are never printed to logs.

**Never commit `.env` to Git.** It is in `.gitignore`.

---

## 2b. New Features (Kaaliye, Excel, WhatsApp)

- **Kaaliye Chat (`A4` / `A5`):** Answers briefly (at most **5 lines**) using read-only tools scoped to your pharmacy only. For batch registration and quantity/removal actions, it prepares a **draft card** (`Confirm` / `Edit` / `Cancel`). Nothing is saved until you click **`Confirm`**. It cannot manage users, passwords, or delete data.
- **Excel import (`B8`):** Download `daawooyin-template.xlsx` (from the **Add** page) or open it from the project folder. Enter data in the **`Daawooyin`** sheet. A month-only expiry (`YYYY-MM`) resolves to the last day of that month. A **preview** and duplicates are shown first, and nothing is saved until you click **`Confirm import`**.
- **WhatsApp (`B7`):** The **Alerts** page has a **`Send to WhatsApp`** button (`wa.me` link) that opens WhatsApp with the alert - you choose the recipient and send it.
- **Medicine forms:** `Ointment / Cream` is used (instead of `Boomaato / Kareem`).

Create the first administrator account (`admin`):
```bash
npm --prefix server run seed:admin
```

---

## 3. Running

Open two terminals:

1. **Server (API):**
```bash
npm --prefix server run start
```
The server starts at `http://127.0.0.1:4000`, checks expiry alerts immediately on startup, and then every day at **07:00 Africa/Mogadishu** (`UTC+3`).

2. **Client (UI):**
```bash
npm --prefix client run dev
```
Open `http://localhost:5173`.

3. **Tests:**
Tests use a separate database (`MONGODB_TEST_URI`, for example `pharmacy_test`) - **they never touch your real data**.
```bash
npm --prefix server test
```

4. **Production build:**
```bash
npm --prefix client run build
```

---

## 4. Testing on a Phone

1. Make sure your computer and phone are connected to the **same Wi-Fi**.
2. Start the server: `npm --prefix server run start`
3. Start the client (it has `host: true`): `npm --prefix client run dev`
4. Find your computer's IP address (`ipconfig` on Windows / `ip a` on Linux), for example `192.168.1.25`.
5. Open the browser on your phone: `http://192.168.1.25:5173`
   *(If the firewall blocks it, allow port `5173` on the local network. Add the IP to `CLIENT_ORIGIN` if you connect directly to the API.)*
6. Test: log in, add a new batch (month-only such as `2027-06`), check the list, alerts, and reports.

---

## 5. Automated Encrypted Backup & Manual Restore

The application uses **`mongodump`** and **`mongorestore`** (*MongoDB Database Tools*), and encrypts the file with **AES-256-GCM** (using a secret password from `.env`) without adding any new dependency.

### 5.1 Configuring `.env` (never commit to Git)
Add to `.env`:
```env
# Optional: primary backup directory (default: ./backups)
BACKUP_DIR=
# Secondary copy directory (for example USB, OneDrive, or Google Drive)
BACKUP_COPY_DIR=D:\PharmacyBackups
# Password used to encrypt and decrypt the archive (at least 8 characters; never print it)
BACKUP_PASSWORD=<enter-a-strong-secret>
# Number of recent backups to keep (default: 14)
BACKUP_RETENTION=14
# Admin warning if no successful backup is found (default: 2 days)
BACKUP_WARN_DAYS=2
```

### 5.2 Running a manual backup
```bash
npm --prefix server run backup
```
The script (`server/src/scripts/backup.js`):
1. Takes a database dump with `mongodump --gzip --archive` (`MONGODB_URI`).
2. Encrypts the archive with **`BACKUP_PASSWORD`** (AES-256-GCM) and immediately deletes the unencrypted file (`pharmacy-YYYY-MM-DDTHH-MM-SS-SSSZ.archive.gz.enc`).
3. Copies the backup to the **`BACKUP_COPY_DIR`** directory and verifies the file size.
4. Keeps the **14 most recent archives** (in both directories) and deletes older ones.
5. Records **success or failure** in `backups/backup.log` and the `BackupRun` collection (secrets and passwords are never written to logs).
6. If no successful backup is found for **2 days**, a clear warning appears at the top of the **Admin** screen.

### 5.3 Daily backup with Windows Task Scheduler
Run once in PowerShell:
```powershell
powershell -ExecutionPolicy Bypass -File "server\src\scripts\setupBackupTask.ps1"
```
The task created (`PharmacyExpiryDailyBackup`):
- Runs every day at **02:00** (you can change it with `-Time "03:30"`).
- Has **`StartWhenAvailable = True`**: if the computer was off at backup time, it runs the missed backup when the computer starts again.
- To check: `Get-ScheduledTask -TaskName PharmacyExpiryDailyBackup | Get-ScheduledTaskInfo`
- To remove: `powershell -ExecutionPolicy Bypass -File "server\src\scripts\setupBackupTask.ps1" -Unregister`

### 5.4 Restoring data (manual restore with explicit confirmation)
Restore **never runs automatically** - it requires an explicit `--confirm=RESTORE` and `BACKUP_PASSWORD` in `.env`.

**Always test on a test database first (never touch `pharmacy`!):**
```powershell
node server/src/scripts/restore.js `
  --file=".\backups\pharmacy-2026-12-29T02-00-00-000Z.archive.gz.enc" `
  --uri="mongodb://127.0.0.1:27017/pharmacy_restore_test" `
  --nsFrom="pharmacy.*" `
  --nsTo="pharmacy_restore_test.*" `
  --drop `
  --confirm=RESTORE
```
If you are restoring the real backup in an emergency after verifying the test restore:
```powershell
node server/src/scripts/restore.js `
  --file="<path-to-archive.enc>" `
  --uri="mongodb://127.0.0.1:27017/pharmacy" `
  --confirm=RESTORE
```
- **Important note:** If you lose `BACKUP_PASSWORD`, the encrypted archive **cannot be opened**. Store the password in a safe place outside this computer (for example a password manager or a locked note).

### 5.5 Linux (optional)
```cron
0 2 * * * cd /path/to/app && npm --prefix server run backup >> backups/backup.log 2>&1
```

---

## 6. Deployment

1. Deploy on a Linux server/VPS or an always-on computer with **HTTPS** (for example an Nginx or Caddy reverse proxy that forwards to `127.0.0.1:4000` and serves `client/dist`).
2. Set `NODE_ENV=production`, a strong `JWT_SECRET`, `CLIENT_ORIGIN=https://your-domain.com`, and `MONGODB_URI`.
3. Bind the database connection (`27017`) to `127.0.0.1` - **never** expose it to the internet.
4. Update dependencies every month (`npm audit`, then run `npm --prefix server test` and `npm --prefix client run build`). Currently both `server` and `client` report `found 0 vulnerabilities` (`--omit=dev`).
5. Set up daily `mongodump` backups off-site (outside the server).
6. If a pharmacy does not pay, the admin can set `subscriptionStatus = unpaid` - the account becomes **read-only**, and data is preserved.
7. https://ai-pharmacy-expiry-agent-git-master-maqaayad.vercel.app/
