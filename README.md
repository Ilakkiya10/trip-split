# TripSplit 🧳💸

**Split group trip expenses fairly: scan a receipt with AI, assign items to
friends, and settle up in the fewest possible payments.**

[![CI](https://github.com/ilakkiya10/trip-split/actions/workflows/ci.yml/badge.svg)](https://github.com/ilakkiya10/trip-split/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)
![Django](https://img.shields.io/badge/Django-6-092E20?logo=django)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

After a group trip someone always has a crumpled restaurant bill and a
spreadsheet. TripSplit replaces that:

1. **Snap the bill.** Claude's vision model reads the merchant, line items,
   GST, service charge and total as structured JSON.
2. **Tap who had what.** Tax and service charge are shared in proportion to
   each person's order.
3. **Settle up.** A greedy minimum-cash-flow algorithm turns a web of debts
   into a short list of payments, for example *"3 transfers instead of 6"*.

---

## Features

| | |
|---|---|
| 🔐 **Accounts** | Email + password, JWT access/refresh tokens with silent refresh in the SPA |
| 👥 **Trips & members** | Add registered friends by email, or guests by name. Only members can see a trip (other users get 404s) |
| 🧾 **Four split modes** | Equal · exact amounts · shares (e.g. a couple = 2) · itemised |
| 📷 **AI receipt scanning** | Claude vision + **forced tool use** with a JSON schema → items, qty, unit price, tax, service charge, total |
| ✅ **Reconciliation** | Flags receipts where items + charges ≠ printed total, or qty × price ≠ line total, both on the server and live in the UI |
| 🎯 **Item assignment UI** | Tap chips, pick-a-person-then-tap, or drag an avatar onto an item; live per-person totals |
| ⚖️ **Balances** | Paid vs share vs settled, per member |
| 💸 **Settle up** | Minimum cash-flow plan, SVG graph of who pays whom, "N instead of M" callout, *Mark as paid* |
| 📰 **Activity feed** | Who added, deleted, scanned or paid what, and when |
| 🇮🇳 **INR done right** | Money stored as **integer paise**; `Intl.NumberFormat('en-IN')` displays ₹1,23,456.78 |
| 🧪 **Demo mode** | No API key? A deterministic fake parser kicks in and the UI shows a banner |

## Screenshots

> _Add screenshots to `docs/screenshots/` and link them here._

| Receipt review & assignment | Settle up graph |
|---|---|
| `docs/screenshots/receipt-review.png` | `docs/screenshots/settle-up.png` |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        SPA["React 19 + TypeScript SPA<br/>TanStack Query · Zustand · RHF · Tailwind v4"]
    end

    subgraph API["Django 6 + DRF (gunicorn)"]
        Views["ViewSets<br/>(membership-scoped)"]
        Ser["Serializers<br/>(validation)"]
        Ledger["services/ledger.py<br/>atomic money writes, balances"]
        Splits["services/splits.py<br/>largest-remainder rounding"]
        Settle["settlement.py<br/>min cash flow (pure)"]
        Receipts["services/receipts.py<br/>ReceiptParser interface"]
    end

    SPA -- "JWT · JSON / multipart" --> Views
    Views --> Ser --> Ledger
    Ledger --> Splits
    Ledger --> Settle
    Views --> Receipts
    Receipts -- "API key set" --> Claude["Anthropic Claude<br/>vision + tool use"]
    Receipts -- "no key (demo)" --> Fake["FakeReceiptParser"]
    Ledger --> PG[("PostgreSQL 16")]
    Views -- "receipt photos" --> Store[("Local media / private S3<br/>presigned URLs")]
```

**Receipt flow**

```mermaid
sequenceDiagram
    participant U as User
    participant SPA
    participant API as Django API
    participant S3 as Storage
    participant C as Claude
    U->>SPA: choose photo
    SPA->>API: POST /trips/:id/receipts/ (multipart)
    API->>API: Pillow validates JPEG/PNG/WebP ≤ 8MB
    API->>S3: save image
    API->>C: image + record_receipt tool (forced)
    C-->>API: tool_use JSON (items, tax, total)
    API->>API: convert to paise + reconcile
    API-->>SPA: parsed receipt + warnings
    U->>SPA: assign items, fix mistakes
    SPA->>API: POST /expenses/ (itemised, receipt id)
    API->>API: transaction: expense + items + splits + activity
```

## The settlement algorithm (summary)

Each member's **net balance** is `(paid + payments sent) − (share + payments received)`.
All balances sum to exactly 0.

1. Put creditors and debtors into two **max-heaps**.
2. Pop the largest debtor and the largest creditor. The debtor pays
   `min(debt, credit)`.
3. Push back whoever still has a balance, and repeat.

Every step settles at least one person, so there are **at most n − 1
transfers**, in **O(n log n)** time and **O(n)** space. The module is pure
Python with docstrings and is covered by 50+ tests, including random groups of
up to 60 people that check the sum invariants.

The "instead of M" number is the **naive pairwise count**: every pair with a
net debt settles directly. The exact minimum is NP-hard, and greedy is a
heuristic. Both points, plus a full worked example, are in
**[docs/settlement-algorithm.md](docs/settlement-algorithm.md)**.

## Tech stack

| Layer | Choices |
|---|---|
| Backend | Python 3.13, Django 6, Django REST Framework, SimpleJWT, django-cors-headers, dj-database-url, psycopg 3, Pillow, WhiteNoise, gunicorn |
| AI | `anthropic` SDK, Claude Sonnet 4.5 (configurable), vision + tool use |
| Storage | Local `media/` or S3 via `django-storages` (private bucket, presigned URLs) |
| Database | PostgreSQL 16 (check & unique constraints, indexes) |
| Frontend | Vite 8, React 19, TypeScript (strict + `noUncheckedIndexedAccess`), React Router, TanStack Query, Zustand, React Hook Form, Tailwind CSS v4 |
| Testing | pytest + pytest-django (126 tests) · Vitest + Testing Library (33 tests) |
| DevOps | Docker, docker-compose, GitHub Actions, AWS (S3, CloudFront, EC2, optional RDS) |

## Getting started

### Option 1: Docker (everything)

```bash
git clone https://github.com/ilakkiya10/trip-split.git
cd trip-split
# Optional: enable real AI scanning (otherwise demo mode)
export ANTHROPIC_API_KEY=sk-ant-...
docker compose up --build
```

* App: <http://localhost:5173>
* API: <http://localhost:8000/api/>
* Admin: <http://localhost:8000/admin/>. Create a login with
  `docker compose exec backend python manage.py createsuperuser`.

### Option 2: Manual

**Backend** (needs Python 3.12+ and a running PostgreSQL)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
createdb trip_split                    # or use any Postgres you have
export DEBUG=1 SECRET_KEY=dev-secret DATABASE_URL=postgres://postgres:postgres@localhost:5432/trip_split
python manage.py migrate
python manage.py runserver             # http://localhost:8000
```

**Frontend** (needs Node 22.22+)

```bash
cd frontend
cp .env.example .env.local             # VITE_API_URL=http://localhost:8000/api
npm install
npm run dev                            # http://localhost:5173
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/trip_split` | Postgres connection (dj-database-url format) |
| `SECRET_KEY` | *(required when `DEBUG=0`)* | Django signing key, also used to sign JWTs |
| `DEBUG` | `0` | `1` for local development |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` | SPA origins allowed to call the API |
| `CSRF_TRUSTED_ORIGINS` | – | Production only |
| `ANTHROPIC_API_KEY` | *(empty → demo mode)* | Enables real receipt scanning |
| `ANTHROPIC_MODEL` | `claude-sonnet-4-5` | Any Claude model with vision |
| `USE_S3` | `0` | `1` stores receipts in S3 |
| `AWS_STORAGE_BUCKET_NAME` | – | Receipts bucket |
| `AWS_S3_REGION_NAME` | `ap-south-1` | Bucket region |
| `RECEIPT_SCAN_RATE` | `30/hour` | Per-user throttle on the AI endpoint |
| `VITE_API_URL` (frontend) | `http://localhost:8000/api` | API base URL, inlined at build time |

## Tests

```bash
# Backend: needs Postgres (the test DB is created automatically)
cd backend && pytest

# Frontend
cd frontend && npm run lint && npm run test -- --run && npm run build
```

What is covered:

* **Settlement** (`test_settlement.py`): empty, single-member and all-settled
  trips, chains, ties, odd paise, huge amounts, invalid ledgers, 25 random
  groups that check invariants, and pairwise netting.
* **Splits & rounding** (`test_splits.py`): the largest-remainder method
  always sums to the total, plus every split mode and itemised tax
  distribution.
* **Receipts** (`test_receipts.py`): rupee → paise parsing, reconciliation
  and tolerance, the Anthropic adapter with a mocked client (checks the forced
  tool call), and image validation.
* **API** (`test_api.py`): auth and refresh, 404s for non-members, member
  rules, validation (exact sums, foreign members, receipt reuse), pagination,
  and a **full flow**: scan → assign → save → settle → mark paid → everyone
  at zero.
* **Frontend**: money parsing (no float errors), split maths that matches the
  backend, graph geometry, the `ItemAssigner` interactions, the
  `SettlementGraph` rendering and accessible name, and the savings callout.

## API overview

All endpoints are under `/api/` and need `Authorization: Bearer <access>`
unless marked public.

| Method | Path | |
|---|---|---|
| POST | `/auth/register/` | public: create an account, returns tokens |
| POST | `/auth/token/` · `/auth/token/refresh/` | public: login and refresh |
| GET | `/auth/me/` | current user |
| GET | `/config/` | public: `{demo_mode, receipt_parser, ...}` |
| GET/POST | `/trips/` | list (paginated) / create |
| GET/PUT/DELETE | `/trips/:id/` | detail (delete: creator only) |
| GET | `/trips/:id/balances/` · `/trips/:id/settlement/` | balances / settlement plan |
| GET/POST/DELETE | `/trips/:id/members/` | add `{email}` or `{name}` |
| GET/POST/PUT/DELETE | `/trips/:id/expenses/` | paginated; split payload documented in `ExpenseSerializer` |
| POST/GET | `/trips/:id/receipts/` | upload (multipart `image`) → parsed receipt |
| GET/POST/DELETE | `/trips/:id/payments/` | record "mark as paid" |
| GET | `/trips/:id/activity/` | paginated feed |

## Project structure

```
trip-split/
├── backend/
│   ├── config/              # settings (env-driven), urls, wsgi, test settings
│   ├── accounts/            # email-login User model, register/me views
│   ├── trips/
│   │   ├── models.py        # Trip, Member, Expense, ExpenseSplit, ExpenseItem, Receipt, Payment, Activity
│   │   ├── settlement.py    # ⭐ pure min-cash-flow algorithm
│   │   ├── services/
│   │   │   ├── splits.py    # split maths + largest-remainder rounding
│   │   │   ├── ledger.py    # atomic writes, balances, settlement plan
│   │   │   └── receipts.py  # ReceiptParser interface, Claude + fake parsers, reconciliation
│   │   ├── serializers.py · views.py · urls.py · admin.py
│   │   └── tests/
│   ├── Dockerfile · requirements*.txt · pytest.ini
├── frontend/
│   ├── src/
│   │   ├── lib/             # api client (JWT refresh), queries, money, splits, graph, types
│   │   ├── stores/          # Zustand: auth, receipt-review draft
│   │   ├── components/      # ItemAssigner, SettlementGraph, BalancesPanel, ...
│   │   └── pages/           # Auth, Trips, TripDetail, AddExpense, ScanReceipt, SettleUp
│   ├── Dockerfile · nginx.conf · vite.config.ts · eslint.config.js
├── docs/
│   ├── settlement-algorithm.md
│   └── aws-deployment.md
├── .github/workflows/ci.yml
└── docker-compose.yml
```

## Design decisions

* **Integer paise everywhere.** `BigIntegerField` in Postgres and `number` in
  TS, never floats. Splits use the largest-remainder method, so
  ₹100 ÷ 3 = 33.34 + 33.33 + 33.33 and no paisa is lost.
* **Fat services, thin views.** Money logic lives in plain functions
  (`splits.py`, `settlement.py`) that can be tested without HTTP or a
  database.
* **The server is the source of truth.** The SPA mirrors the split maths for
  live previews, but the API recomputes and validates everything.
* **Structured AI output via tool use**, not by parsing free text. The model
  must fill a JSON schema, and the result is still reconciled because models
  make mistakes.
* **404, not 403, for other people's trips**, so trip IDs can't be enumerated.
* **Transactions** wrap every money write: an expense, its splits, items and
  activity entry are saved together or not at all.

## Future improvements

* Exact minimum settlement for small groups (bitmask DP over zero-sum subsets).
* Multi-currency trips with exchange-rate snapshots.
* Async receipt parsing (SQS/Celery) with progress updates.
* httpOnly refresh-token cookie instead of `localStorage`.
* Editing existing expenses in the UI (the API already supports `PUT`).
* UPI deep links (`upi://pay?...`) on "Mark as paid".
* Invite links for friends who haven't registered yet; guest → user claiming.
* PWA/offline support for adding expenses without signal.

## License

[MIT](LICENSE) © 2026 Ilakkiya R
