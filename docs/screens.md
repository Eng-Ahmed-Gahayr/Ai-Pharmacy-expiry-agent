# Screen Specifications (Mobile-First, English UI)

All UI text lives in one file (`client/src/so.js`). Medicine names remain exactly as entered.
Every expiry status is shown with **color + English label + icon** (never color alone).
Touch targets are at least `44px-48px` tall with high-contrast text.

## Color Tokens (`PLAN.md`)
| Token | Background | Text | Icon + Word Example |
|---|---|---|---|
| Primary | `#1D4ED8` | `#FFFFFF` | Header, primary buttons, active nav |
| Page / Card | `#F8FAFC` / `#FFFFFF` | `#0F172A` | Layout canvas and cards |
| Expired | `#B91C1C` | `#FFFFFF` | `XCircle` + expired label |
| Urgent (`0-30` days) | `#C2410C` | `#FFFFFF` | `AlertTriangle` + urgent label |
| Soon (`31-90` days) | `#FDE047` | `#422006` | `Clock` + soon label |
| Normal (`>90` days) | `#15803D` | `#FFFFFF` | `CheckCircle2` + normal label |

## Navigation Layout
- **Top bar:** App title, current pharmacy name (or admin label), logout button.
- **Unpaid banner (`M4`):** Clear read-only notice when `subscriptionStatus === 'unpaid'`; write actions are disabled while viewing continues.
- **Bottom navigation (mobile) / top tabs (desktop):**
  - Pharmacy users (`owner`/`employee`): Dashboard, Add Batch, Batches, Reports (+ Agent/Staff links).
  - Admin (`admin`): Pharmacies, Users, System Logs.

## 1. Login (`/login`)
- English title & short subtitle (never claims medicine safety/genuineness).
- Email input, password input, large primary login button.
- Clear error alert for wrong password, disabled account, or rate limit (`429`).

## 2. Dashboard (`/`)
- Warning banner if daily expiry job did not run (`M2`).
- 4 status cards (color + icon + English word + count): Expired, Urgent (`0-30d`), Soon (`31-90d`), Normal (`>90d`).
- Stock summary card separating **available stock** (excludes expired) from **expired stock** (flagged!).
- Financial card: **value at risk** and **missing price count**.
- Unread alerts count linking to Alerts screen.
- Daily AI summary card (shows LLM summary, template fallback, or "not configured" status).

## 3. Add Batch (`/add`) - Under 1 Minute on Phone
- **AI-first conversational intake (`A7`):** The assistant greets the user, asks for medicine details, and builds a draft from the chat. The user can type `schema` to see the current draft and remaining fields. Unclear fields stay blank.
- **Read-only draft card:** Shows the extracted fields, missing fields, strength conflicts, and the deterministically resolved expiry date. Nothing is saved until the user clicks **Confirm and save**.
- Optional **package photo scan (`S1`)**, barcode intake (`S3`/`S4`), invoice photo (`S2`), and Excel import (`B8`) remain available in a collapsed section.
- Required draft fields:
  - Medicine name (as entered)
  - Category (`Tablet`, `Capsule`, `Syrup`, `Injection`, `Ointment / cream`, `Drops`)
  - Batch number (auto-uppercased)
  - Quantity (integer >= 0)
  - Expiry date (supports both full `YYYY-MM-DD` and month-only `YYYY-MM`; month-only shows resolved last day preview)
- Optional fields (clearly labeled):
  - Supplier
  - Purchase price (per unit)
- Large primary **Confirm and save** button. Inline duplicate/validation errors.

## 4. Batches (`/batches`)
- Search input (medicine name / batch no), status filter chips (All, Expired, Urgent, Soon, Normal), toggle to show/hide removed & finished batches.
- Mobile-first cards (table on wide desktop) showing medicine name as entered, batch no, expiry date, days left, status badge (color + icon + word), quantity (`expired` clearly flagged and excluded from available stock), unit price or missing-price marker.
- Action buttons per active batch: Update quantity, Mark finished, Mark removed.
- Every action opens a **confirmation modal** with optional note; nothing saves until the user explicitly confirms (`confirm: true`).
- Recent `ActionLog` section below or expandable.

## 5. Alerts (`/alerts`)
- Unread badge & filter (All / Unread / Level).
- Each alert card shows status badge (color + icon + word), medicine name, batch no, expiry date, message, email delivery status (`sent` / `failed` / `not_configured`), and Mark Read button.
- Owner can configure alert thresholds (e.g. `7,30,60,90`) and alert email address, plus trigger a manual alert check.
- Clear note if SMTP email is not configured (dashboard alerts still work).

## 6. Reports (`/reports`)
- Filter bar: status level, date range (`from`/`to`), category, supplier, toggle for normal batches.
- Summary metrics: **Value at risk**, **Missing prices count**, **Available stock**, **Expired stock**.
- Filtered batch list with days left, status badge, quantity, unit price, and subtotal value at risk.
- Print / CSV export option using browser-native APIs (no extra dependency).

## 7. Staff & Agent (Supporting Minimal Screens)
- **Staff (`owner` only):** List employees, add employee, disable/enable employee, reset password.
- **Agent (`owner`/`employee`):** Read-only quick tools (expiring soon, action history, report), daily summary refresh, create pending stock action proposal, and explicit Confirm / Cancel buttons on pending proposals.

## 8. Admin (`/admin`) - Minimal SaaS Console
- **AI pharmacy registration (`A7`):** Admin describes the pharmacy and owner in chat; AI fills a read-only draft `{ name, city, alertEmail, ownerName, ownerEmail }` and shows missing/invalid fields. The owner password is entered only in the confirmation card, never sent to AI. Nothing is created until the admin clicks **Create pharmacy**.
- List pharmacies with toggle/select for `subscriptionStatus` (`active` / `unpaid`) and `active` flag.
- List users and reset passwords.
- View recent `JobRun` history and `ErrorLog` entries (`M2`).
