# LabNova Phase 2 — Backend Foundation

This package adds a Node.js/Express + MongoDB API for **computer laboratories only**. The supplied Phase 1 ZIP is included unchanged as `LabNova_Phase1_original.zip`.

## Important delivery note
The supplied Phase 1 archive contained only `index.html` and `README.md`; it did not contain the React `src/` directory, `package.json`, or the referenced Vite application source. Therefore this delivery does **not** modify or visually integrate the Phase 1 UI. The backend is provided as a separate API foundation. To wire buttons/forms into this API, the complete React source is needed.

## Requirements
- Node.js 18+
- MongoDB local instance or MongoDB Atlas connection

## Setup
1. Extract `LabNova_Phase2.zip`.
2. Open the `backend` folder in a terminal.
3. Run `npm install`.
4. Copy `.env.example` to `.env` and configure `MONGODB_URI`, `JWT_SECRET`, and admin credentials.
5. Run `npm run seed:admin` to create/update the admin account.
6. Run `npm run dev`.

API base URL: `http://localhost:5000/api`

Health check: `GET /api/health`

## Main endpoints
- `POST /auth/register` — public user/owner registration (admin is not allowed)
- `POST /auth/login`
- `GET /auth/admin/status` — public; reports whether an admin account exists (drives first-time admin setup)
- `POST /auth/admin/setup` — public; creates the first admin account only while no admin exists and requires the `ADMIN_SETUP_KEY` one-time setup key from `.env` (returns 409 afterwards). Does not sign in automatically.
- `GET /admin/ai-config` — admin; AI Control status (masked key, endpoint, model, source: `admin` / `env` / `none`)
- `PUT /admin/ai-config` — admin; saves `{ apiKey, apiUrl, model, provider }`. The key is encrypted (AES-256-GCM) in MongoDB, never returned in full; a blank `apiKey` keeps the current key.
- `DELETE /admin/ai-config` — admin; removes the stored key (falls back to `.env` or the rule-based demo assistant)
- `POST /admin/ai-config/test` — admin; sends a tiny test request to the configured provider
- `POST /chatbot` / `GET /chatbot/info` — use the admin-saved LLM key when present (otherwise `AI_API_KEY` env, otherwise rule-based demo mode)
- `GET /auth/me` — Bearer token required
- `GET /labs` — approved computer labs
- `POST /labs` — owner/admin
- `GET /labs/mine` — owner/admin
- `PATCH /labs/:id/approval` — admin
- `GET /computers/lab/:labId`
- `POST /computers` — owner/admin
- `PATCH /computers/:id/status` — owner/admin
- `POST /bookings` — user
- `GET /bookings/mine` — current role's bookings
- `PATCH /bookings/:id/status` — owner/admin
- `PATCH /bookings/:id/cancel`
- `GET /maintenance` / `POST /maintenance` / `PATCH /maintenance/:id` — owner/admin
- `GET /notifications` / `PATCH /notifications/:id/read`
- `POST /payments/simulate-success` — user; simulated only, no money is charged
- `GET /payments/mine`
- `GET /reviews/lab/:labId` / `POST /reviews`
- `POST /insurance` / `GET /insurance` — admin list
- `POST /ai/chat` — database-backed assistant fallback, not generative AI
- `GET /admin/stats` / `GET /admin/users` / `PATCH /admin/users/:id/active`

All protected endpoints require `Authorization: Bearer <JWT>`.

## Example registration
```json
{
  "name": "Lab Owner",
  "email": "owner@example.com",
  "password": "UseAUniquePassword123",
  "role": "owner",
  "institutionName": "Example College"
}
```

## Example create computer lab
```json
{
  "name": "Computer Lab A",
  "institutionName": "Example College",
  "address": "College Road",
  "city": "Surat",
  "state": "Gujarat",
  "hourlyRate": 500,
  "totalComputers": 25,
  "facilities": ["Wi-Fi", "Projector", "AC"]
}
```

## Example create computer
```json
{
  "lab": "MONGODB_LAB_ID",
  "computerNumber": "PC-01",
  "processor": "Intel Core i5",
  "ramGB": 16,
  "storageGB": 512,
  "operatingSystem": "Windows 11",
  "installedSoftware": ["VS Code", "Python"]
}
```

## Booking notes
Bookings are checked against approved labs and available inventory. This initial API performs an overlap check and records selected computer IDs. For a public production deployment, use MongoDB transactions/atomic reservation locks on a replica set, define owner approval/payment sequencing, cancellation policy, time-zone policy and automated slot release before accepting real customers. This starter does not claim production-grade concurrency guarantees.

## Scope and honest limitations
- Payment endpoint is a **simulation**, not Razorpay.
- AI endpoint is a database-backed search fallback, not a live LLM integration.
- QR generation, email/SMS OTP, file upload/document verification, Socket.IO live events and hardware/OS telemetry are not yet implemented.
- Computer status is managed by owner/admin through API; it does not automatically detect whether a PC is physically on or in use.
- No real payment or insurance policy is issued.
- Run and test locally before deployment; no successful install/build/test is claimed in this package.

## Security
Change all sample credentials. Use HTTPS in deployment, a strong random JWT secret, strict CORS, database backups and production-grade validation. Do not expose `.env`.
