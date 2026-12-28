# La-socodka Dhicitaanka Dawooyinka (AI Pharmacy Expiry Agent)

Barnaamij SaaS ah oo ka caawiya farmashiyada Somaliland inay la socdaan taariikhda dhicitaanka dawooyinka (batch-level), helaan digniino waqtigooda ku yimaada, yareeyaanna khasaaraha.

> **Fiiro gaar ah:** Barnaamijkani **waligiis ma sheego** in dawadu ammaan tahay ama asal tahay. Tallaabo kasta oo kaydka wax ka beddelaysa **qof baa xaqiijiya**. Xisaabinta dhicitaanku waxay ku salaysan tahay koodh go'an (`server/expiry.js`), AI-guna waligiis ma xisaabiyo mana abuuro taariikh, tiro, ama qiime.

---

## 1. Rakibaadda (Install)

Waxaad u baahan tahay:
- **Node.js 20+** (ama 24)
- **MongoDB Community Server** oo kombuyuutarka ku shaqaynaya (`127.0.0.1:27017`)
- **Git** (ikhtiyaari)

Soo deji / fur galka mashruuca, kadibna rakib xidhmooyinka:

```bash
npm --prefix server install
npm --prefix client install
```

---

## 2. Habaynta `.env`

Nuqul ka samee `.env.example` kuna magacaab `.env` galka ugu sarreeya mashruuca:

```bash
cp .env.example .env
```

Windows PowerShell:
```powershell
Copy-Item .env.example .env
```

Buuxi ugu yaraan meelahan:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/pharmacy
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/pharmacy_test
JWT_SECRET=<geli-sir-dheer-oo-aan-la-qiyaasi-karin>

ADMIN_NAME=Maamule
ADMIN_EMAIL=admin@farmashi.so
ADMIN_PASSWORD=<eray-sir-ah-oo-xooggan-ugu-yaraan-8-xaraf>
```

Meelaha ikhtiyaariga ah (barnaamijku way la'aan wuu shaqaynayaa):
- **Iimaylka (SMTP):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Haddii la baneeyo, app-ku wuxuu muujinayaa **"Lama habayn"** digniinaha dashboard-kuna way shaqaynayaan.
- **AI Provider (`LLM_PROVIDER`):** Dooro **`gemini`** (default) ama **`claude`** (Anthropic API).
  - Haddii `LLM_PROVIDER=gemini`: buuxi `GEMINI_API_KEY` iyo `GEMINI_MODEL` (default: `gemini-3.5-flash-lite`).
  - Haddii `LLM_PROVIDER=claude`: buuxi `ANTHROPIC_API_KEY` iyo `ANTHROPIC_MODEL` (tusaale: `claude-haiku-4-5`).
  - Haddii furaha la baneeyo, soo koobista maalinlaha ah, sawir-akhriska, iyo Kaaliye chat waxay muujinayaan **"Lama habayn"** mana jabiyaan digniinaha ama foomamka caadiga ah. Haddii xadka codsiyada (`429`) ama mashquul (`503`/`529`) uu dhaco, Kaaliye wuxuu soo bandhigayaa fariimo Soomaali ah oo kala duwan. Furayaasha API waligaa laguma daabaco logs-ka.

**Waligaa `.env` ha gelin Git.** Way ku jirtaa `.gitignore`.

---

## 2b. Astaamaha Cusub (Kaaliye, Excel, WhatsApp)

- **Kaaliye Chat (`A4` / `A5`):** Wuxuu ku jawaabaa Af-Soomaali gaaban (ugu badnaan **5 sadar**), wuxuuna xogta ka soo qaataa qalabka akhriska ee farmashigaaga oo kaliya. Diiwaangelinta batch-yada iyo beddelka tirada/saarista wuxuu u soo jeediyaa **kaadh qabyo ah** (`Xaqiiji` / `Beddel` / `Ka noqo`). Waxba lama kaydiyo ilaa aad gujiso **`Xaqiiji`**. Lama maamuli karo isticmaalayaasha, erayada sirta ah, ama tirtirista xogta.
- **Soo dejinta Excel (`B8`):** Ka soo deji `daawooyin-template.xlsx` (bogga **Ku dar**) ama ka fur galka mashruuca. Geli xogta sheet-ka **`Daawooyin`**. Taariikhda bil-kaliya (`YYYY-MM`) waxay noqotaa maalinta ugu dambeysa ee bishaas. Marka hore waxaa la muujiyaa **preview** iyo kuwa nuqulka ah (duplicates), waxbana lama kaydiyo ilaa aad gujiso **`Xaqiiji soo dejinta`**.
- **WhatsApp (`B7`):** Bogga **Digniinaha** wuxuu leeyahay badhanka **`U dir WhatsApp`** (`wa.me` link) oo digniinta ku fura WhatsApp — adigaa doorta qofka aad u dirayso oo dira.
- **Noocyada dawooyinka:** Waxaa la isticmaalaa `Boomaato / Kareem (Cream)` (halkii `Boorso / Kareem`).

Samee akoonka maamulaha ugu horreeya (`admin`):
```bash
npm --prefix server run seed:admin
```

---

## 3. Sida loo bilaabo (Run)

Fur laba terminal:

1. **Server-ka (API):**
```bash
npm --prefix server run start
```
Server-ku wuxuu ku bilaabmaa `http://127.0.0.1:4000`, wuxuu isla markiiba hubiyaa digniinaha dhicitaanka, kadibna maalin kasta **07:00 Africa/Mogadishu** (`UTC+3`).

2. **Client-ka (UI):**
```bash
npm --prefix client run dev
```
Fur `http://localhost:5173`.

3. **Tijaabooyinka (Tests):**
Tijaabooyinku waxay isticmaalaan kayd xog gaar ah (`MONGODB_TEST_URI`, tusaale `pharmacy_test`) — **ma taabtaan xogtaada dhabta ah**.
```bash
npm --prefix server test
```

4. **Dhisidda production-ka:**
```bash
npm --prefix client run build
```

---

## 4. Tijaabinta Telefoonka (Test on a Phone)

1. Hubi in kombuyuutarka iyo telefoonku ku xidhan yihiin **hal Wi-Fi**.
2. Bilaab server-ka: `npm --prefix server run start`
3. Bilaab client-ka (wuxuu leeyahay `host: true`): `npm --prefix client run dev`
4. Ka eeg IP-ga kombuyuutarkaaga (`ipconfig` Windows / `ip a` Linux), tusaale `192.168.1.25`.
5. Telefoonka ka fur browser-ka: `http://192.168.1.25:5173`
   *(Haddii firewall-ku xannibo, u oggolow port `5173` shabakadda gudaha. Ku dar IP-ga `CLIENT_ORIGIN` haddii aad si toos ah ula xidhiidho API-ga.)*
6. Tijaabi: soo gal, ku dar batch cusub (bil kaliya sida `2027-06`), hubi liiska, digniinaha, iyo warbixinta.

---

## 5. Kaydinta iyo Soo Celinta Xogta (Backup & Restore with `mongodump`)

Barnaamijku wuxuu isticmaalaa **`mongodump`** (oo ka tirsan *MongoDB Database Tools*).

### Kaydinta (Backup):
```bash
npm --prefix server run backup
```
Ama si toos ah:
```bash
mongodump --uri="mongodb://127.0.0.1:27017/pharmacy" --out="./backups/pharmacy-2026-12-28"
```

### Soo celinta (Restore):
```bash
mongorestore --uri="mongodb://127.0.0.1:27017/pharmacy_restore_test" "./backups/pharmacy-2026-12-28/pharmacy"
```
Marka hore mar walba ku tijaabi kayd cusub (`pharmacy_restore_test`) si aadan xogtaada dhabta ah u tirtirin.

### Kaydin maalinle ah (Daily schedule):
- **Linux (`crontab -e`):**
  ```cron
  0 2 * * * cd /path/to/app && npm --prefix server run backup >> backups/backup.log 2>&1
  ```
- **Windows Task Scheduler:** Samee task maalinle ah oo orda `node server/src/scripts/backup.js`.

---

## 6. Gelinta Hawada / Deploy

1. Deji server Linux/VPS ama kombuyuutar go'an oo leh **HTTPS** (tusaale: Nginx ama Caddy reverse proxy oo ku haga `127.0.0.1:4000` kuna adeega `client/dist`).
2. Deji `NODE_ENV=production`, `JWT_SECRET` xooggan, `CLIENT_ORIGIN=https://your-domain.com`, iyo `MONGODB_URI`.
3. Xidhiidhka database-ka (`27017`) ku koob `127.0.0.1` — **waligaa** ha u furin internet-ka.
4. Bil walba cusboonaysii dependencies (`npm audit`, kadibna orod `npm --prefix server test` iyo `npm --prefix client run build`). Hadda `server` iyo `client` labaduba waxay ku jiraan `found 0 vulnerabilities` (`--omit=dev`).
5. Deji kaydinta maalinlaha ah ee `mongodump` meel ka baxsan server-ka (off-site).
6. Haddii farmashi aanu lacagta bixin, maamulku (`admin`) wuxuu u beddeli karaa `subscriptionStatus = unpaid` — akoonku wuxuu noqdaa **akhris kaliya**, xogtana waa la ilaaliyaa.
