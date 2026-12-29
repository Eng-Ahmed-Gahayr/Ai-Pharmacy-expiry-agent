# AI Pharmacy Expiry Agent: project rules

Read PLAN.md before any task.

## Purpose
Help pharmacies in Somaliland track medicine expiry, get timely alerts and cut losses. SaaS, many pharmacies.

## Stack
React + Vite + Tailwind (client/), Node + Express + Mongoose 9 (server/), local MongoDB Community Server (not Atlas). JavaScript only.
Connection string comes from `MONGODB_URI` in `.env` (e.g. `mongodb://127.0.0.1:27017/pharmacy`).
LLM provider: Gemini API or Anthropic Claude, selected by `LLM_PROVIDER` in `.env`. Read `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `ANTHROPIC_API_KEY`, and `ANTHROPIC_MODEL` from `.env`.

## Hard rules
- Do ONE task ID from PLAN.md per request. Show a short plan, wait for approval, stop when done.
- Expiry math is deterministic code (server/expiry.js). The LLM never calculates or invents dates, stock or prices.
- Check current official Gemini/Anthropic API docs before writing any LLM API call. Handle rate limit errors without breaking alerts.
- Backups use `mongodump`; README explains how.
- Every database query is scoped by pharmacyId taken from the verified token, never from the request body or the LLM.
- Never state that a medicine is safe or genuine. Humans confirm every action.
- No patients, prescriptions or delivery features. S8 is the only sales exception: record sold unit quantity against a selected batch and reduce stock only after `Confirm`; do not store customers, prices, or revenue.
- UI text in English; medicine names as entered; code and comments in English.
- Secrets only in .env (gitignored). Never print or commit them.
- Avoid new dependencies; say why before adding one.
- A task is done only when its tests pass and the check steps are explained. Never claim untested work works.
- Ask before deleting files or data.
