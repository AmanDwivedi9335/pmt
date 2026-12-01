# Fieldwork - Project Operations Portal

A pnpm monorepo with a working Next.js application, NestJS REST API and MongoDB persistence. The implemented operational path covers client/project setup, work orders and BOQ, confirmed historical tracker imports, direct material supply and delivery records, an immutable project stock ledger, installation approval and reversal, quantity-limited invoicing, partial payment, tasks and reports.

**This is an implemented and tested operational baseline. It does not yet fulfill the entire master specification or qualify as production-ready.** See [delivery status and remaining requirements](docs/STATUS.md) before using it for live business operations.

## Run

Requires Node 22 LTS, pnpm 10.28.2 and a MongoDB replica set. Use Docker Compose for local supporting services:

```sh
cp .env.example .env
pnpm install --frozen-lockfile
docker compose up -d --wait mongodb minio mailpit
pnpm db:push
pnpm dev
```

Open [the portal](http://localhost:3000), create an organization and invite your team. [API route documentation](http://localhost:4000/api/docs) is available after starting the API. Run `pnpm jobs:dev` separately for queued email, scans and notifications.

Use the `APP_ORIGIN` URL from your root `.env` if it differs from the template. For local Windows development, port 3001 avoids the conflict with pgAdmin on port 3000. `pnpm dev` binds `WEB_PORT` and loads the root web/API routing settings. Run `pnpm doctor` (or `pnpm doctor --login` to test saved seed credentials) to diagnose local services. See [local configuration](docs/LOCAL_CONFIGURATION.md).

Optional development fixture: set NODE_ENV=development, SEED_EMAIL and a strong SEED_PASSWORD in your local environment, then run `pnpm db:seed`. The seed refuses existing accounts and never runs in production. It creates the Bagmane opening figures from `tests/fixtures/bagmane-acceptance.csv`. **The original reference workbook was not present in the workspace.** The included fixture is explicitly transcribed from the request.

## Verification

Google Drive can store new uploads using personal Gmail OAuth or a service account with a Workspace Shared Drive. See [Google Drive setup and environment variables](docs/GOOGLE_DRIVE_SETUP.md) for account creation, folder access, configuration and verification.

Project creation supports an optional client work order (PDF, PNG or JPEG, up to 10 MB) and an optional precise client site location. Work orders use the private document upload and scan flow. Budget can be left blank and defaults to zero.

For the embedded Google Maps location picker, set `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` in the root `.env` before building/restarting the web app. Enable Maps JavaScript API and Places API (New), with billing and browser domain restrictions. Without a key, users can copy coordinates from Google Maps and enter them manually. Punch-in/out records save distance and GPS accuracy comparisons against a 100 m site radius; attendance reports show within-site, outside-site, uncertain or unconfigured results. This is a GPS-based attendance aid, not a guarantee of physical presence. Existing visits keep their original data.

```sh
# Set TEST_DATABASE_URL to a MongoDB database whose name ends in _test.
# Run pnpm db:push with DATABASE_URL set to that same URI before testing.
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

Browser tests require the local API/web and Microsoft Edge (or change the Playwright channel to your installed browser). Database tests cover real MongoDB transactions, tenant/project access, duplicate receipts, concurrent stock deductions, installation limits, competing invoices, partial payments, invalid workflow rollback, historical balances and exports.

## Documentation

- [Architecture, assumptions and ordered plan](docs/IMPLEMENTATION.md)
- [REST contracts and business workflows](docs/API.md)
- [Setup, deployment, outbox, backup and recovery](docs/OPERATIONS.md)
- [Actual delivery status and limitations](docs/STATUS.md)
- [Executed verification evidence](docs/VERIFICATION.md)
- [Production-readiness and UAT checklist](docs/PRODUCTION_READINESS.md)

No credentials are committed. Local `.env`, database files, test outputs and screenshots are ignored. For hosted development or deployment, set `DATABASE_URL` to an authenticated MongoDB replica set or Atlas cluster.

Project operations use direct material supply: a purchase order is no longer required and purchase/dispatch routes are retired. Supply records capture accepted, damaged and rejected quantities, delivery date and challan, sender, receiver, location and transport details. Only accepted quantities increase stock. Installation reports capture visitors, agency, working hours, optional attendance links, site payments and pending work; only approved quantities affect stock and billing. The billing screen shows material eligibility, invoice breakdowns and customer receipts separately from installation site expenses.

Existing historical purchase data is retained in storage. Optional detail fields allow older stock and installation records to remain readable; missing values display as unknown. Regenerate the Prisma client after pulling this change (`pnpm db:generate`) and restart the API/web. These additions are optional MongoDB JSON fields; no historical backfill is required. Site payments are operational report entries, not an accounts-payable ledger, and should be recorded once per voucher on one installation report.
