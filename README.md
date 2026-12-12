# Bill-Guard (Pre-Bill Guard / SafeDraft)

Pre-billing safety and review layer between raw usage metering and final invoice collection — built for real-world B2B usage-based billing and international SaaS buyers.

## Pages & User Flows

1. **[index.html](index.html) — Interactive Product Overview, Sandbox & Real-Time AI Copilot**
   - Multi-account Global B2B Draft Guard (`Acme UK`, `Nordic DE`, `Kuroda JP`)
   - Live Stripe 4-API Audit Trail + Printable Verified Draft + JSON Receipt Export
   - 3D 4-Step Workflow Slabs (`Billing Meters`, `Upcoming Previews`, `Draft Invoices`, `Credit Notes`)
   - Interactive Scale Estimator (`100k` – `10M events/mo`)
   - Floating **Bill-Guard AI Copilot** (`End User` & `B2B Finance` modes) with **Photo** and **File** (`CSV`/`JSON`/`Log`/`PDF`) upload, drag-and-drop, and 1-click sample CSV inspection

2. **[login.html](login.html) — Customer & Company Portal Authentication**
   - **Customer Demo:** `billing@acmeglobal.co.uk` / `customer123` (or `billing@nordiccloud.de`, `billing@kuroda.jp`)
   - **Company Finance Ops Demo:** `finance@billguard.io` / `company123`
   - Supports signing in with any custom email to auto-create a live customer workspace

3. **[portal.html](portal.html) — Customer & Company Billing, Pre-Billing, Transactions & Data Portal**
   - **Pre-Billing Guard:** Baseline vs. flagged spike bars, Hard Trust Guardrail (`HTTP 409`), buyer holds, instant pre-bill credit notes, and clean settlement
   - **Billing & Invoices:** Card & settlement ledger, credit note history, and JSON export
   - **Transactions & Bills:** Full transaction bill ledger (`txn_...`), add manual/API transaction bills, and download individual bill receipts
   - **Company & Consumer Info:** Editable target company details, tax/GST ID, industry, consumer segment, personal contact, phone, email, and monthly spend cap
   - **Usage Data & Logs:** Searchable telemetry table, CSV export, and live `POST /api/events` API tester
   - **Real-Time Sync:** Powered by Server-Sent Events (`GET /api/stream`) + `BroadcastChannel` and backed by persistent JSON storage (`data/billguard-db.json`)

## Running Locally

```powershell
npm.cmd install
npm.cmd test
node server/index.js
```

Open **http://localhost:4173/** (or **http://localhost:4173/login.html**).
