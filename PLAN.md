# Build plan

## How to work
Do ONE task (one ID) per request. Read only the files that task needs. After it: run tests, say how to check it by hand, tick the box, stop.

## Existing code
server/expiry.js, models.js, test.js: keep and extend.

## Architecture
React -> Express REST API -> Local MongoDB Community Server
Daily job (07:00 Africa/Mogadishu, also on server start) -> expiry.js -> alerts -> agent summary -> dashboard + email

## 1. Planning
- [x] P1 docs/requirements.md: users, four MVP features, out of scope
- [x] P2 docs/questions.md: questions for 5 Hargeisa pharmacies (answered by the owner, not the AI)

## 2. Design
- [x] D1 docs/api.md: endpoints, inputs, errors, role for each
- [x] D2 docs/screens.md: login, dashboard, add batch, batches, alerts, reports
- [x] D3 Tailwind theme with the colors below

### Colors
| Use | Color | Text on it |
|---|---|---|
| Primary (buttons, header) | #1D4ED8 | white |
| Page background / cards | #F8FAFC / #FFFFFF | #0F172A |
| Expired | #B91C1C | white |
| Urgent (0-30 days) | #C2410C | white |
| Soon (31-90 days) | #FDE047 | #422006 |
| Normal (over 90 days) | #15803D | white |

Status is always shown with a word and icon too, never color alone. Mobile first, large buttons.

## 3. Development
- [x] B1 Express app, .env (`MONGODB_URI`, e.g. `mongodb://127.0.0.1:27017/pharmacy`), local MongoDB connection
- [x] B2 Login, hashed passwords, roles owner/employee/admin; admin creates pharmacies
- [x] B3 Medicines and batches API; month-only expiry = last day; duplicates rejected
- [x] B4 Actions (quantity, finished, removed) with ActionLog
- [x] B5 Daily expiry job (7/30/60/90, configurable); no duplicate alerts
- [x] B6 Email delivery for alerts; dashboard alerts still work if email fails
- [x] B7 "U dir WhatsApp" button on Alerts using a `wa.me` link, sent by the user
- [x] B8 Excel import with `daawooyin-template.xlsx` (sheet "Daawooyin"), preview, confirm, report duplicates, `YYYY-MM` = last day
- [x] B9 Supplier return message draft in Somali from real batch data, editable and sent via `wa.me`
- [x] F1 Login screen and layout
- [x] F2 Add batch (phone, under one minute)
- [x] F3 Batch list and dashboard; expired stock flagged and hidden from available stock
- [x] F4 Alerts screen
- [x] F5 Fixed-height mobile-first Kaaliye chat panel (internal scroll, pinned input, smart auto-scroll)
- [x] R1 Reports with filters, value at risk, count of missing prices
- [x] A1 Agent tools (read only): expiring batches, action history, report
- [x] A2 Daily Somali summary (Gemini API: `GEMINI_API_KEY`, `GEMINI_MODEL` default `gemini-3.5-flash-lite`; check official docs before writing the call); normal alerts still go out if the LLM fails or hits rate limits
- [x] A3 Agent actions and follow-ups, only after user confirms
- [x] A4 Kaaliye chat box (Somali UI, message history, optional photo upload)
- [x] A5 Kaaliye chat does daily work in Somali using tool results only; draft cards (`Xaqiiji` / `Beddel` / `Ka noqo`) for batch registration and stock actions; no user/password/delete actions; max 5-line answers; fallback when Gemini fails or hits rate limits
- [x] A6 "Maxaan maanta qabtaa?" daily priority ranking by code (days left + value); AI explains sell first / contact supplier / remove; expired never suggested for sale
- [x] S1 Photo scan; user confirms before saving, unclear fields stay empty
- [x] S2 Invoice photo multi-item extraction into editable preview; missing batch/expiry stays empty; saves only on `Xaqiiji`
- [x] S3 Barcode intake with pharmacy-only medicine lookup, GS1 DataMatrix batch/expiry, editable draft, and save on `Xaqiiji`
- [x] S4 Barcode image upload decoded in-browser, with manual-number fallback and camera scanning retained
- [x] S5 Shared barcode catalogue with pharmacy-first lookup, confirmation-only inserts, and admin corrections
- [x] S6 Pro multi-branch plan with admin-set branch limit and monthly price, owner branch switching, and aggregated expiry report
- [x] S7 Low-stock thresholds and alerts with a Kaaliye restock draft; requests save only after `Xaqiiji`, stock quantities stay unchanged
- [x] S8 Batch-level sale deduction: review the quantity being sold, reduce stock only on `Xaqiiji`, and record the movement in ActionLog; no prices, customers, or revenue
- [x] C1 Live calculation consistency across Home/report/alerts/chat/daily summary, exact <=7d / 8-90d pharmacist wording, and scanned strength conflict checks
- [x] S9 "Tiri kaydka" batch count screen, live low-stock ("Wuu sii dhammaanayaa") alerts clearing on restock, and last count date
- [x] F6 Home redesign with theme variables (blue #1D4ED8 primary, violet #6D28D9 AI only), greeting, 3 big numbers, Sawir daawo CTA, top 5 actions, 5-line summary
- [x] S10 Admin branch creation under existing Pro pharmacy (no new owner email), clear branch-limit messages, and violet-for-AI polish
- [x] F8 Prevent browser auto-translation (`lang="en"`, `translate="no"`, `meta name="google" content="notranslate"`)
- [x] F7 App-wide AI-first website workspace (public AI landing page with top-right sign-in; open the real Kaaliye page first after sign-in; one assistant surface; dark navy and blue system; 4 nav items; alerts bell; Shaqaale and Laamaha in profile menu; existing workflows preserved)
- [x] F9 English user interface and assistant responses across the public landing page, authenticated workspace, alerts, drafts, and admin screens; preserve all medicine names as entered
- [x] A7 AI-first Add intake and admin registration: conversational AI chat collects medicine batch fields (or pharmacy + owner fields for admin), deterministic `schema` reply shows the draft and remaining fields, unclear/secret values are never invented or accepted, and nothing is saved until human confirm

## 4. Testing (also after every task above)
- [x] T1 API tests: validation, duplicates, dates around midnight
- [ ] T2 End to end on a real phone: login, add, alert, report
- [ ] T3 Pilot with 1-2 pharmacies for 2 weeks

## 5. Security (build in from B1, verify before the pilot)
- [x] X1 Test that pharmacy A cannot read or change pharmacy B (including chat and Excel import)
- [x] X2 Login rate limit, input validation, security headers, CORS
- [ ] X3 HTTPS, secrets in .env, npm audit clean
- [x] X4 The agent cannot choose pharmacyId; text from records is treated as data, not instructions
- [x] X5 QA matrix: multi-branch & multi-pharmacy isolation, employee branch lock, branch limit, and unpaid read-only enforced on server

## 6. Maintenance
- [x] M1 Daily database backup using `mongodump` (steps in README) and one tested restore
- [x] M2 Error log, and a warning if the daily job did not run
- [x] M3 Monthly dependency updates, then run tests
- [x] M4 Subscription status: unpaid = read only, data kept

## Order
P, D, B, F, R, then X and T, pilot, M. Agent (A) and scan (S) after the basic alerts work.
