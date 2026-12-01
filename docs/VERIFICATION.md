# Executed verification - 28 October 2026

## Supply, installation and billing alignment - 1 December 2026

- Removed purchase workflow screens and routes; retained historical database records and compatibility for existing supply staff permissions.
- API/web TypeScript checks, changed-file ESLint, and the optimized production web build passed.
- Fifteen focused tests passed across operational detail validation, controller policies, domain invariants and Excel register export. Export verification reads the generated workbook back and checks 101 deliveries, damaged quantities, site vouchers and customer allocations.
- The new browser test passed against the current local web code with mocked API responses. It records delivery and installation details, checks their submitted payloads and displayed records, confirms procurement is absent, and checks billing eligibility, retention and customer receipts.
- Real database integration suites (`operations.test.ts` and `boq.test.ts`) timed out in setup because the dedicated local MongoDB service was unavailable. Docker Desktop's engine was also unavailable. Those suites and full database-backed browser acceptance remain unverified for this change.

## Work order upload investigation - 1 December 2026

The public portal at `https://web-sepia-nine.vercel.app` still serves a project form that uploads directly to the signed storage URL. The reported URL targets `localhost:9000`, so the browser attempts to contact storage on the user's computer. The remote `main` branch is at `018325f`; the existing local API-upload fix, `5e3717e`, has not been pushed. The current working tree also contains Google Drive integration changes that require deployment with the web/API/worker and matching server-side configuration.

The local form sends multipart bytes through the authenticated API and retains its project/document authorization when retrying. Upload confirmation now returns a recoverable HTTP 503 for unavailable S3 or Drive metadata, releases the S3 client, and does not queue a scan after failed verification. Size/type mismatches still return HTTP 409.

Verified against the current working tree:

- 30 focused upload, Google Drive, environment/domain and web-settings tests passed; changed API/test files passed ESLint and Prettier checks.
- API and web TypeScript checks, compiled API build and optimized Next.js production build passed.
- The project creation browser test passed against the compiled local application, a dedicated test database and temporary S3-compatible test storage. Simulated transfer and confirmation failures were retried successfully, leaving exactly one project and one document.
- The configured Google Drive account authenticated and confirmed writable access to the PMT Assets My Drive folder. This was a read-only metadata check, not a real Drive upload or scanning test.

The live site has not been redeployed by this investigation. Production upload verification remains pending deployment. `MALWARE_SCAN_URL` is absent from the local environment; stored uploads must remain quarantined until a configured scanner and worker verify them.

## Local-login configuration follow-up

A later local check found that the API was stopped and pgAdmin occupied port 3000. The running web development server had selected port 3001 while APP_ORIGIN still specified 3000. Root `.env` was aligned to APP_ORIGIN=http://localhost:3001 and WEB_PORT=3001, preserving pgAdmin. Web startup now reads the selected root settings and binds the port explicitly.

The existing saved seed email/password matched the persisted administrator account. The actual credentials passed HTTP login and a separate real-browser login/dashboard/reload/logout check without printing secrets or recording credential traces. No account overwrite or password reset was performed. The full operational browser acceptance scenario also passed on port 3001.

Lint, workspace type checks and **49 tests across seven files** passed after adding port/origin, API-response and configurable-session-lifetime regression cases. SESSION_DAYS now controls session expiry and is validated from 1 to 30 days. `pnpm doctor` checks the database, migrations, saved account, API/proxy, SMTP and storage; `pnpm doctor --login` additionally checks real login/session/dashboard access.

Dependency checks found SMTP on localhost:1025 and object storage on localhost:9000 unavailable, no MALWARE_SCAN_URL, no running jobs worker and no configured OTLP collector. Docker's engine was unavailable. Core login is working; email and document infrastructure still requires configuration. See LOCAL_CONFIGURATION.md for exact commands and findings.

Environment: Windows, Node 22.22.3, pnpm 10.28.2, local PostgreSQL 16. No original reference workbook was available.

## Passed

- Prisma schema formatting/generation and all three migrations applied to separate development and test databases.
- `pnpm lint` and workspace TypeScript checks.
- `pnpm test`: **41 passing checks across five test files**. Real PostgreSQL transactions are used for API, concurrency, permission and outbox tests.
- `pnpm build`: shared package, compiled NestJS API and optimized Next.js application using webpack.
- Playwright in Microsoft Edge against the **compiled API and compiled web server**: one complete multi-user acceptance workflow passed.
- Browser workflow: registration, client/catalog/project/site contract setup, work-order approval, project activation, metadata-aware tracker confirmation, actual receipt, independent site engineer submission, administrator verification/approval, invoice issue, partial payment, Excel/PDF downloads and logout/login persistence.
- Bagmane fixture begins at ordered 2600, supplied 500, installed 192, pending supply 2100, pending installation 2408, on hand 308. The browser test then receives 100 and approves installation of 40, producing supplied 600, installed 232, on hand 368. An installation invoice of 944 with a payment of 200 leaves 744 outstanding.
- Desktop/mobile dashboard screenshots visually inspected. Actual downloaded PDF was rendered, inspected and its project/outstanding text checked. A separate 30-line, four-page PDF layout test was rendered and inspected, including repeating headers and footers.
- Backup script created a custom PostgreSQL dump and SHA-256. Restore script restored it into a newly created isolated database. Native PostgreSQL queries confirmed matching organization, stock movement, invoice and payment allocation counts, net stock quantity and invoice total. This is a local test-data rehearsal, not production RPO/RTO evidence.
- Outbox tests prove concurrent claiming, retry/backoff, stable deduplication identity and fail-closed scanning when no scanner is configured. Email transport is injected in these tests; successful real SMTP delivery is not claimed.

## Not verified

- Docker container builds or deployment: Docker Desktop's engine remained unavailable after a background startup attempt.
- Real S3 uploads and full malware-scanning lifecycle, real SMTP delivery, an OTLP collector or alert delivery.
- Production TLS/ingress/secrets, managed backups/PITR, object-storage recovery, production restore time, business UAT or ASVS compliance.
- Requirements still listed in STATUS.md; tests are not evidence that those unimplemented features exist.

Compiled local services are started on http://localhost:3000 (web) and http://localhost:4000 (API). Re-run `pnpm dev` or the documented compiled start commands after ending the desktop session. Supporting service and secret configuration remains environment-specific.
