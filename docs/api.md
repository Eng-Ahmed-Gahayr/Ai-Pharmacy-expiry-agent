# API Specification

Base URL: `/api`
Content-Type: `application/json` (except `POST /api/scan` which accepts `multipart/form-data`).
Auth: `Authorization: Bearer <jwt>` signed with `JWT_SECRET`.
Tenant scoping: Every pharmacy-level query uses `req.user.pharmacyId` from the verified JWT — never from the request body, query string, or LLM output.
Read-only subscription rule (`M4`): When a pharmacy's `subscriptionStatus === 'unpaid'`, write operations (`POST`/`PATCH`/`PUT`/`DELETE`) by `owner` or `employee` return `402 PAYMENT_REQUIRED` while all `GET` endpoints keep working and data stays intact.

## Standard Error Format
```json
{ "error": "CODE", "message": "Human-readable message" }
```
Common status codes: `400` validation error, `401` missing/invalid token, `402` unpaid subscription (read-only), `403` forbidden role or disabled account, `404` not found (also returned for cross-pharmacy IDs), `409` duplicate record, `429` rate limited, `500` server error.

## Health & Status
| Method | Path | Role | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Returns `{ ok, db, emailConfigured, geminiConfigured, jobWarning }`. |

## Auth & Users
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `POST` | `/api/auth/login` | Public (rate-limited) | `{ email, password }` | `400`, `401`, `403` (disabled), `429` |
| `GET` | `/api/auth/me` | Any authenticated | — | `401`, `403` |
| `POST` | `/api/auth/change-password` | Any authenticated | `{ currentPassword, newPassword }` | `400`, `401` |
| `GET` | `/api/staff` | `owner` | — (scoped to `pharmacyId`) | `401`, `403` |
| `POST` | `/api/staff` | `owner` | `{ name, email, password }` (creates `employee` in own pharmacy) | `400`, `402`, `409` |
| `PATCH` | `/api/staff/:id` | `owner` | `{ active?: boolean, name?: string }` | `400`, `402`, `404` |
| `POST` | `/api/staff/:id/reset-password` | `owner` | `{ newPassword }` (own pharmacy only) | `400`, `402`, `404` |

## Admin (SaaS Management)
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `GET` | `/api/admin/pharmacies` | `admin` | — | `401`, `403` |
| `POST` | `/api/admin/pharmacy-intake` | `admin` | `{ message, history?, draft? }` — conversational AI draft `{ name, city, alertEmail, ownerName, ownerEmail }`; normal replies stay conversational and deterministic invalid-field warnings are appended when needed; never saves and refuses passwords in chat; `schema` returns the draft and `Still needed: ...` list without calling the LLM | `400`, `401`, `403`, `429`, `503` |
| `POST` | `/api/admin/pharmacies` | `admin` | `{ name, city?, alertEmail?, thresholds?, subscriptionStatus?, owner: { name, email, password } }` — password is entered separately in the confirmation card, never sent to AI | `400`, `409` |
| `PATCH` | `/api/admin/pharmacies/:id` | `admin` | `{ name?, city?, alertEmail?, thresholds?, active?, subscriptionStatus? }` | `400`, `404` |
| `GET` | `/api/admin/users` | `admin` | Optional `?pharmacyId=` | `401`, `403` |
| `POST` | `/api/admin/users/:id/reset-password` | `admin` | `{ newPassword }` | `400`, `404` |
| `GET` | `/api/admin/errors` | `admin` | Optional `?limit=` | `401`, `403` |
| `GET` | `/api/admin/jobs` | `admin` | Optional `?limit=` | `401`, `403` |

## Medicines & Batches
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `GET` | `/api/medicines` | `owner`, `employee` | Optional `?q=` | `401`, `403` |
| `POST` | `/api/medicines` | `owner`, `employee` | `{ name, category, strength? }` | `400`, `402`, `409` |
| `PATCH` | `/api/medicines/:id/low-stock-threshold` | `owner` | `{ lowStockThreshold }` (integer `0`–`1000000`; `0` disables the alert) | `400`, `402`, `404` |
| `GET` | `/api/stock` | `owner`, `employee` | — (medicine totals exclude expired batches; includes threshold and low-stock state) | `401`, `403` |
| `GET` | `/api/restock-requests` | `owner`, `employee` | — (confirmed restock requests for this pharmacy) | `401`, `403` |
| `GET` | `/api/batches` | `owner`, `employee` | Optional `?status=active\|removed\|finished&level=expired\|urgent\|soon\|normal&q=&category=&includeExpired=true\|false` | `401`, `403` |
| `GET` | `/api/batches/:id` | `owner`, `employee` | — | `401`, `404` |
| `POST` | `/api/batches` | `owner`, `employee` | `{ medicineName, category, batchNo, quantity, expiryDate ("YYYY-MM" or "YYYY-MM-DD"), strength?, supplier?, purchasePrice? }` — finds/creates medicine, rejects duplicate `(pharmacyId, medicineId, batchNo)` | `400`, `402`, `409` |
| `PATCH` | `/api/batches/:id` | `owner`, `employee` | `{ expiryDate?, supplier?, purchasePrice?, batchNo? }` | `400`, `402`, `404`, `409` |

Notes:
- Month-only `expiryDate` (`YYYY-MM`) is resolved deterministically by `server/expiry.js` to the last calendar day of that month.
- `expired` batches are flagged with `level: 'expired'` and excluded from `availableQuantity` totals.

## Stock Actions & ActionLog
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `POST` | `/api/batches/:id/actions` | `owner`, `employee` | `{ type: 'sold' \| 'set_quantity' \| 'finished' \| 'removed', quantity?, note?, confirm: true }`; `sold` quantity is deducted from this active, non-expired batch | `400`, `402`, `404`, `409` |
| `GET` | `/api/actions` | `owner`, `employee` | Optional `?batchId=&limit=` | `401`, `403` |

`confirm: true` is required so every state-changing action reflects explicit human confirmation.
The `sold` action records only units sold and the resulting batch quantity in `ActionLog`; it does not store prices, customers, or revenue.

## Alerts & Daily Job
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `GET` | `/api/alerts` | `owner`, `employee` | Optional `?unread=true&level=low_stock` (expiry and low-stock alerts) | `401`, `403` |
| `PATCH` | `/api/alerts/:id/read` | `owner`, `employee` | — | `401`, `402`, `404` |
| `POST` | `/api/alerts/run` | `owner`, `admin` | — (triggers idempotent alert check for own pharmacy or all for admin) | `401`, `402`, `403` |
| `GET` | `/api/settings` | `owner`, `employee` | — (returns pharmacy thresholds, alertEmail, subscriptionStatus, integration flags) | `401`, `403` |
| `PATCH` | `/api/settings` | `owner` | `{ thresholds?: number[], alertEmail?: string }` | `400`, `402`, `403` |

## Reports & Dashboard
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `GET` | `/api/dashboard` | `owner`, `employee` | — (counts by status, availableStock vs expiredStock, valueAtRisk, missingPrice, unreadAlerts, jobWarning, latestSummary) | `401`, `403` |
| `GET` | `/api/reports/expiry` | `owner`, `employee` | Optional `?level=&from=&to=&category=&supplier=&includeNormal=true\|false` | `401`, `403` |

Returns deterministic `items`, `valueAtRisk`, `missingPrice`, `totalQuantity`, `expiredQuantity`, `availableQuantity`.

## AI Agent & Photo Scan
| Method | Path | Role | Inputs | Errors |
|---|---|---|---|---|
| `POST` | `/api/agent/tools/expiring` | `owner`, `employee` | `{ withinDays? }` (read-only; server sets `pharmacyId`) | `401`, `403` |
| `POST` | `/api/agent/tools/actions` | `owner`, `employee` | `{ limit? }` (read-only) | `401`, `403` |
| `POST` | `/api/agent/tools/report` | `owner`, `employee` | `{ level?, from?, to?, category?, supplier? }` (read-only) | `401`, `403` |
| `GET` | `/api/agent/summary` | `owner`, `employee` | — (returns latest daily summary and status: `gemini`, `template`, `not_configured`, or `rate_limited`) | `401`, `403` |
| `POST` | `/api/agent/summary/generate` | `owner` | — (generates or falls back without breaking alerts) | `401`, `402`, `403` |
| `POST` | `/api/agent/chat` | `owner`, `employee` | JSON `{ message, messages? }` or `multipart/form-data` (`message`, `messages?`, `image`). Answers from read-only tools; creates pending `register_batch`, `stock_action`, or `restock_request` drafts without saving. Restock draft never guesses quantity and never changes stock. Refuses user/password/delete tools. Returns graceful `ok: false` when Gemini is unconfigured/rate-limited. | `400`, `401`, `403` |
| `POST` | `/api/agent/intake/chat` | `owner`, `employee` | `{ message, history?, draft? }` — conversational Add draft; one turn extracts only explicitly stated medicine batch fields, merges them into the draft, and returns `{ reply, draft, missingFields, strengthConflict, readyToConfirm, saved: false }`; normal replies stay conversational (missing fields are returned in `missingFields` and shown in the draft card); `schema` returns the draft and `Still needed: ...` list deterministically without calling the LLM; never writes to DB | `400`, `401`, `403`, `429`, `503` |
| `POST` | `/api/agent/proposals` | `owner`, `employee` | `{ batchId, type: 'set_quantity' \| 'finished' \| 'removed', quantity?, note? }` (creates pending proposal; never modifies stock!) | `400`, `402`, `404` |
| `GET` | `/api/agent/proposals` | `owner`, `employee` | — (lists pending proposals for own pharmacy) | `401`, `403` |
| `PATCH` | `/api/agent/proposals/:id` | `owner`, `employee` | `{ payload? }` (for `register_batch` / `restock_request`) or `{ type?, quantity?, note? }` (for `stock_action`). Edits pending draft without saving. | `400`, `402`, `404` |
| `POST` | `/api/agent/proposals/:id/confirm` | `owner`, `employee` | `{ confirm: true }` (registers batch, applies stock action, or saves a restock request; restock request does not change stock) | `400`, `402`, `404`, `409` |
| `POST` | `/api/agent/proposals/:id/cancel` | `owner`, `employee` | — | `402`, `404` |
| `POST` | `/api/scan` | `owner`, `employee` | `multipart/form-data` with `image` file (`jpeg`/`png`/`webp`, max 5 MB). Returns draft fields only; unclear fields are empty `""` / `null`. Never writes to DB. | `400`, `401`, `429`, `503` |
