# Payday — Payroll & Expense Dashboard

A compact, responsive admin dashboard built to demonstrate a practical React + TypeScript workflow: Redux Toolkit state, route-level code splitting, accessible UI patterns, and Jest/Testing Library coverage.

## Preview

![Payday dashboard preview](./public/dashboard-preview.svg)

The preview is a lightweight design mockup included in the repository. Run the app locally for the live, interactive dashboard.

## Features

- **Overview:** monthly base payroll and expense breakdown in a configurable reporting currency, with original transaction currencies retained.
- **Employees:** searchable employee records with legal-entity, country, department, employment-status, and effective-dated base-salary fields.
- **Organization:** configure legal entities, payroll currencies, timezones, and departments in Settings.
- **Multi-currency:** record expense currencies, configure append-only effective-dated exchange-rate history, and choose a workspace reporting currency. Conversions use the most recent direct or inverse quote on/before each transaction date, with USD triangulation when needed.
- **Rate provenance:** demo rates are clearly marked illustrative. Rates marked verified require a source URL but are only user-attested; the app does not fetch or independently validate rates or sources. Missing rates make converted totals unavailable rather than mixing currencies or assuming parity.
- **Compensation:** maintain effective-dated earnings, deductions, employer contributions, and evidence-gated statutory components.
- **Payroll periods:** configure supported frequencies, calculate immutable employee/component snapshots, submit for review, record approvals or rejections, and view finalized history.
- **Expenses:** filter by date, category, status, currency, legal entity, and department; record named approvals or rejections with comments; finalized claims cannot be edited or deleted.
- **Budgets & reports:** create monthly category budgets globally or per legal entity, compare approved actuals with pending claims, identify unbudgeted spend and missing FX rates, and export CSV/PDF reports.
- **General ledger foundation:** manage company-scoped account groups, accounts, and open accounting periods; edit/delete only eligible unreferenced setup records and preparer-owned draft journals; require independent approval before posting; and derive trial balances from posted journal lines.
- **Financial intelligence:** review workspace-scoped budget risk, pending approvals, possible duplicate claims, and approved expenses above three times their same-category/same-currency 12-month median. Signals are explainable rules for review, not fraud determinations or automated decisions.
- **Authentication & access:** invite-only local-password accounts, multi-workspace membership, entity-scoped roles, expiring one-time invite/reset links, session revocation on password reset, and workspace audit history.
- **Exports:** expense exports preserve the original amount and currency, include the reporting-currency conversion and rate provenance, and clearly identify unavailable rates.
- **No payments:** the application does not connect to a bank, create payment instructions, or initiate money transfers.
- **Routing:** React Router routes are loaded with `React.lazy` and `Suspense`.
- **Accessibility:** semantic landmarks, skip link, labeled search inputs, table captions, visible keyboard focus, status text (not color alone), and reduced-motion support.
- **Tests:** Jest + React Testing Library UI coverage plus API integration and decimal-calculation tests for expense decisions and budgets.

## Tech stack

React 18 · TypeScript 5 · Vite · Tailwind CSS 3 · Redux Toolkit · React Router 6 · jsPDF · Jest · React Testing Library

## Getting started

Requires Node.js 18+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Backend setup

The Express + PostgreSQL API is located in [`backend/`](./backend).

1. Create a PostgreSQL database in pgAdmin, for example `payday`. Back up existing data and validate migrations against a non-production database before deployment.
2. Copy `backend/.env.example` to `backend/.env` and set the database credentials.
3. Install and start the API:

```bash
npm install
npm --prefix backend install
npm run dev:api
```

4. Visit the frontend and use the owner setup form with `BOOTSTRAP_SETUP_TOKEN` to create the first owner and workspace. Remove or rotate the bootstrap secret after setup. Owners can invite users; invitations and password-reset links are generated for administrators to share manually (no email sender is configured).
5. In a second terminal, start the frontend:

```bash
npm run dev
```

The API is available at `http://localhost:3001`. On startup it applies ordered SQL migrations under `backend/migrations/`, then seeds the existing demo records. Existing employee salaries are migrated as monthly USD base compensation; existing expense records retain their original amounts and are assigned USD as their legacy currency. Existing Paid/Pending values are preserved as legacy fields. Existing employees are not assigned to a legal entity, and no payroll history is fabricated.

The reporting currency and exchange-rate history are configured in Settings. A rate is effective from its date until a newer rate for that pair applies. Rates are append-only and entered manually; there is no market-data provider. Reporting conversions use decimal arithmetic and round to the target currency's minor unit. Payroll calculations use arbitrary-precision decimal arithmetic and persist decimal strings to PostgreSQL `NUMERIC` columns. Financial amounts are serialized as decimal strings by the API so clients do not lose precision through binary floating-point numbers.

The expense workflow allows one final decision per claim. A reviewer name and a rejection reason are required; reviewer identity is self-reported. Approved expenses count as budget actuals, pending expenses are reported separately, and rejected expenses are excluded. Budgets are monthly, category-based, and may be global or scoped to a legal entity. A budget and entity budget for the same category and month cannot overlap. Each budget line is reported in its configured currency; global totals are not combined across currencies. Unbudgeted expenses use the configured reporting currency. Missing conversion rates are shown as unavailable rather than treated as zero.

The payroll workflow supports monthly, semi-monthly, biweekly, weekly, and custom periods. Statutory rates and formulas are not provided. Statutory components require jurisdiction/source metadata and a recorded reviewer name before calculation, but source authority and reviewer identity are not independently verified. Configure and review country-specific rules with qualified local professionals before using the software for production payroll. Payroll/expense approvals use the authenticated user identity; audit events record the actor and changed field names, not field values.

Phase 2 payroll foundation adds effective-dated taxable/non-taxable treatment, overtime/bonus categories, decimal payroll adjustments, and final-settlement records. Nepal calculation remains intentionally blocked until all required statutory rule versions are effective, independently reviewed, and approved. It does not contain unverified Nepal tax brackets or contribution rates.

Phase 3 adds migration-backed MFA enrollment/confirmation, AES-256-GCM encrypted TOTP secrets, MFA-gated sessions, and provider-independent identity configuration metadata. TOTP is opt-in and requires `MFA_ENCRYPTION_KEY`; external OIDC onboarding and recovery codes remain production integration work.

Phase 4 adds payroll batch preparation, locking, submission, independent approval/rejection, approval-limit tables, approved-batch immutability triggers, employee bank-account verification metadata, duplicate-payment fingerprints, and append-only payment/status ledgers. Live payment execution remains disabled.

Phase 5 adds a provider-independent payment adapter interface, a sandbox CSV adapter, payment-file checksum records, reconciliation imports, and disabled NCHL/CorporatePAY/NPI placeholders. No bank-authoritative file format or live payment integration is enabled until official onboarding documentation and written authorization are obtained.

Phase 6 adds a country/module activation registry. Nepal is the only activated payroll foundation jurisdiction; future-country entries remain placeholders and cannot be activated by the API.

Phase 7 adds the Accounting workspace foundation: workspace/entity-scoped company, ledger-master, mapping-version, cost-centre, accounting-period, voucher/sync/reconciliation schemas; RLS and audit triggers; accounting role gates; and Accounting navigation. The UI supports registering Tally-linked companies and cost centres and drafting/validating mappings. Ledger masters remain unverified until a connector import is implemented, so mappings cannot be activated and Tally voucher generation/synchronization remain disabled. TallyPrime version and host are not yet verified; there is no connector, public or local Tally endpoint configuration, or live synchronization.

Phase 8 begins the multi-company general-ledger engine. Each existing legal entity is treated as an accounting company inside its current workspace, while the separate `accounting_companies` records continue to represent Tally-linked company identities. It adds company-scoped CRUD for account groups, accounts, open accounting periods, and preparer-owned draft journals; maker-checker approval; a separate posting action with per-period numbering; permanent period locking; and trial balances derived only from posted lines. Referenced accounts and groups cannot have accounting meaning changed; periods with journals cannot be edited or deleted; locked periods cannot be changed; posted/approved journals remain immutable; and journal deletion is limited to eligible drafts. Database constraints/RLS and triggers enforce balanced posting, open-period dates, no self-approval/posting, and immutability after posting. This is a foundational company-currency ledger only: no historical journals are auto-created, and payroll/expense posting, foreign-currency accounting, an interactive reversal workflow, tax rules, external Tally sync, company-specific role assignments, and production accounting policy review remain future work.

The API uses a dedicated PostgreSQL application role (`payday_app` in the example configuration) that must be a non-superuser and must not have `BYPASSRLS`; workspace and entity access is enforced with request-scoped PostgreSQL row-level security. Create that role and grant it the required database/schema/table privileges before starting the API. Passwords are hashed with scrypt, session tokens are stored as hashes and issued in HttpOnly cookies, and state-changing browser requests require the CSRF token and an allowed origin. Account invitations and password resets are one-time, expiring links; there is no email delivery provider. Review the migration and deployment configuration in a non-production database before production use.

Migrations run during API startup using a PostgreSQL advisory lock. Deployments should follow the organization’s database backup, change-approval, and rollback procedures; do not point a development instance at production.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and create a production build |
| `npm run preview` | Preview the production build |
| `npm test` | Run Jest tests |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage |
| `npm run build:api` | Type-check the Express API |
| `npm run build:all` | Build frontend and API |
| `npm run test:api` | Run API/domain/migration tests using an in-memory database fixture |
| `npm run test:all` | Run frontend and backend tests |

## Project structure

```text
src/
  app/                 Redux store and typed hooks
  components/          Sidebar, top bar, stat card, status pill
  features/
    payroll/           Payroll slice + reducer tests
    expenses/          Expenses slice + reducer tests
  pages/               Overview, Employees, Compensation, Payroll, Expenses, Accounting, Budgets & reports, Settings, Help
  test/                Jest setup
  App.tsx               Lazy routes and application shell
  index.css             Tailwind layers and dashboard styles
  main.tsx              React entry point
```

## Accessibility checks

- Use `Tab` / `Shift+Tab` to move through navigation, search, and actions.
- Press `Enter` or `Space` to activate focused links and buttons.
- Use the “Skip to main content” link to bypass navigation.
- Search controls have explicit accessible names; tables have captions.
- Focus indicators remain visible and motion is reduced when requested by the OS.

## Screenshots

`public/dashboard-preview.svg` is the README preview. To capture real app screenshots, run the app and save browser captures (for example, Overview, Employees, and Expenses) into `public/`, then update the image links above.

## Notes

This is a portfolio/demo project. The frontend reads and writes dashboard records through the Express API, which persists them in PostgreSQL. Demo seed data is illustrative USD. Payroll calculations are configurable component arithmetic, not a jurisdictionally verified tax/compliance engine or a payment-processing system.

Set `VITE_API_URL` when the API is hosted somewhere other than `http://localhost:3001`.
