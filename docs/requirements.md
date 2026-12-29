# Requirements

## Purpose
AI Pharmacy Expiry Agent is a multi-pharmacy SaaS application that helps pharmacies in Somaliland track medicine expiry at the batch level, receive timely alerts, and reduce financial losses from expired stock.

## Users and Roles
| Role | Description | Key Capabilities |
|---|---|---|
| `owner` | Pharmacy owner or manager | Manages their pharmacy's medicines, batches, alerts, stock actions, and reports; reviews expiry risk and missing prices; creates and disables employee accounts in their own pharmacy; resets passwords within their own pharmacy. |
| `employee` | Pharmacy staff member | Registers batches, views expiring/expired stock and alerts, and performs confirmed stock actions within their assigned pharmacy. |
| `admin` | Platform administrator | Creates and manages pharmacy accounts in the SaaS system; can reset passwords. |

All pharmacy-level users (`owner`, `employee`) are strictly scoped to their own `pharmacyId` derived from their verified authentication token.

## MVP Features
The MVP consists of exactly four features:

1. **Medicine registration (batch-level)**
   - Register medicines and track stock at the individual batch level.
   - **Required fields:** medicine name, category, batch number, quantity, expiry date.
   - **Optional fields:** supplier, purchase price.
   - Mobile-first entry workflow designed to complete in under one minute on a phone.
   - The Add flow uses conversational AI to collect the batch details and prepare a draft; nothing is saved until the user confirms.
   - Month-only expiry input resolves deterministically to the last day of that month.
   - Duplicate batch entries are rejected.
   - Medicine names are stored and displayed exactly as entered.

2. **Automatic expiry monitoring**
   - Deterministic expiry calculation performed in code (`server/expiry.js`).
   - Runs automatically via a daily job at `07:00 Africa/Mogadishu` and on server startup.
   - Categorizes batches into status bands:
     - **Expired** (past expiry date) - flagged and excluded from available stock.
     - **Urgent** (`0-30` days remaining).
     - **Soon** (`31-90` days remaining).
     - **Normal** (over `90` days remaining).
   - Every status is always shown with a word and icon in addition to color.

3. **Smart expiry alerts**
   - Generates alerts at configurable day thresholds (default: `7`, `30`, `60`, and `90` days).
   - Prevents duplicate alerts for the same batch and threshold.
   - Delivers alerts to the dashboard and email.
   - Once later AI features are added, standard rule-based alerts continue to go out even if an LLM call fails.

4. **Expiry reports**
   - Filterable expiry reports by status, date range, or relevant batch criteria.
   - Calculates total value at risk from expiring/expired batches.
   - Displays the count of batches with missing prices so financial exposure is never silently underestimated.

## Supporting Requirements
These requirements enable the MVP to operate safely and reliably, and are tracked separately from the four MVP features above:

- **Stock actions & `ActionLog`:** Updating quantities, marking batches finished, and marking batches removed, with each action recorded in `ActionLog`. Every action requires human confirmation.
- **Authentication & authorization:** Login with hashed passwords and role-based access (`owner`, `employee`, `admin`). Admins create pharmacies. The `owner` creates and disables `employee` accounts in their own pharmacy. Either `owner` (within their own pharmacy) or `admin` can reset passwords.
- **Multi-pharmacy isolation:** Every database query is scoped by `pharmacyId` taken from the verified token, never from the request body or an LLM. Pharmacy A must never read or modify Pharmacy B's data.
- **Localization & UX:** All UI text is in English; medicine names remain as entered; code, docs, and comments are in English. Mobile-first layout with large buttons and accessible status indicators (color + word + icon).
- **Safety & determinism:** The system never states that a medicine is safe or genuine. Humans confirm every action. Expiry math is deterministic code; an LLM never calculates or invents dates, stock counts, or prices.
- **Security & reliability baseline:** Secrets stored only in `.env` (gitignored), HTTPS, input validation, login rate limiting, security headers, CORS restrictions, clean dependency audits, error logging, warning if the daily job fails to run, and daily database backups with a tested restore.

## Planned After Core MVP Alerts Work
- **AI Agent (`A1-A3`):** Read-only agent tools (expiring batches, action history, report), daily summary with non-LLM fallback, and user-confirmed agent actions/follow-ups.
- **Photo scan (`S1`):** Scan medicine packaging; unclear fields remain empty and user confirms before saving.
- **Subscription enforcement (`M4`):** Unpaid accounts become read-only while keeping data intact.

## Low Stock & Stock Count Extension (Beyond MVP)
- **Extension note:** Low-stock monitoring and the **"Stock count"** screen extend the four-feature MVP so pharmacies can count remaining shelf quantities per batch and avoid running out of essential stock. No billing, POS checkout, customer tracking, or sales revenue features are added here.
- **"Stock count" (batch stock count):** Staff enter the remaining integer quantity per active batch and save only after clicking `Confirm`. Every confirmed count updates batch stock, updates the batch's last count date, and records a `stock_count` entry in `ActionLog`.
- **Optional minimum per medicine:** Each medicine may have an optional `lowStockThreshold` (`0` disables the alert).
- **Usable stock calculation:** Computed deterministically in code by summing non-expired, active (not removed or finished) batches for each medicine.
- **Low-stock alert:** When usable stock is at or below the medicine's minimum (and minimum > 0), show **"Running low"** without duplicates. The alert clears automatically when usable stock is restocked above the minimum.
- **Last count date:** Shown per medicine and per batch so staff can see when stock was last verified.

## Out of Scope
- Sales / point-of-sale (POS) transactions
- Patient management or patient records
- Prescriptions or clinical advice
- Delivery or logistics features
- Verifying or claiming that a medicine is safe, effective, or genuine
- LLM calculation or invention of expiry dates, stock quantities, or prices
