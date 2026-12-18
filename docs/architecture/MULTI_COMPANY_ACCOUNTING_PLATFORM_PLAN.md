# Multi-company Accounting Platform — Architecture & Delivery Plan

**Repository:** `subediSanjok/payroll-expense-dashboard`  
**Status:** Architecture proposal; not an implementation or compliance certification  
**Product name:** To be decided  
**Initial jurisdiction:** Nepal (country code `NP`)  
**Product scope:** Multi-company accounting + payroll + expenses + inventory  
**Existing stack:** React 18, TypeScript, Vite, Tailwind, Redux Toolkit, React Router, Express, PostgreSQL, decimal.js

## 1. Product direction

Evolve the existing payroll and expense dashboard into a multi-company accounting and operations platform inspired by the capabilities of TallyPrime. Build original software and workflows; do not copy Tally's proprietary source code, branding, or protected interface.

Each customer account may contain multiple companies/legal entities. Each company has its own users and permissions, financial years, base/reporting currency, chart of accounts, vouchers, tax configuration, stock locations, inventory, payroll, expenses, and reports. Users may be members of more than one company, with different roles in each.

Nepal is the first production country pack. Other countries may be represented in the architecture and data model, but must remain disabled until their tax, payroll, accounting, and statutory rules have been independently validated.

### Product principles

1. **Accounting is the financial source of truth.** Every posted financial event is represented by immutable, balanced double-entry journal lines.
2. **Tenant isolation is mandatory.** Every company-owned record is scoped to a company; every query and mutation enforces membership and permissions server-side.
3. **Drafts are editable; posted entries are not.** Corrections use reversals and replacement entries, with a complete audit trail.
4. **No floating-point money.** Use PostgreSQL NUMERIC and decimal.js; serialize amounts as decimal strings.
5. **Effective-dated, evidence-backed rules.** Tax and payroll rules are versioned, have jurisdiction, effective dates, source references, review metadata, and explicit activation status.
6. **Module boundaries are clear.** Payroll, expenses, sales, purchases, banking, and inventory create accounting events through a shared posting service.
7. **No false payment claims.** Recording a payment voucher is not proof a bank transfer settled.

## 2. Existing repository assessment

The repository already includes:
- React/TypeScript/Vite frontend with lazy routes and Redux Toolkit.
- Express/PostgreSQL backend and ordered SQL migrations.
- Employee, legal-entity, department, compensation, payroll-period, payroll approval, expense, and exchange-rate workflows.
- Decimal-safe payroll and currency conversion logic.
- Frontend and API tests.

Important gaps visible in the current README and code:
- No authentication or role-based access control is currently implemented.
- Existing employee, expense, payroll, and organization records are not consistently scoped to a tenant/company.
- Existing `legal_entities` are not yet a complete tenant/accounting-company model.
- The current API contains direct CRUD routes and does not yet have a central journal posting engine.
- There are no general-ledger, voucher, sales/purchase, stock, bank reconciliation, or accounting-period lock modules.
- Existing demo data and legacy employee/expense tables need a carefully tested tenant/company backfill before tenant constraints are enforced.

**Do not rewrite the working payroll/expense modules wholesale.** Refactor their persistence and workflow boundaries incrementally.

## 3. Target architecture

Start with a modular monolith, not microservices. This is simpler to deploy and test while keeping domain boundaries explicit. Extract services only when there is a measured operational need.

### Frontend

Keep React, TypeScript, Vite, Tailwind, Redux Toolkit, and React Router.

Suggested feature layout:

```text
src/
  app/                 # store, providers, route guards, active company context
  components/          # shared UI, tables, forms, command/search palette
  features/
    identity/          # sign-in, invitations, profile
    companies/         # company switcher, company setup
    accounting/        # chart of accounts, vouchers, journals, ledger
    sales/             # customers, invoices, receipts, credit notes
    purchases/         # suppliers, bills, payments, debit notes
    inventory/         # items, units, warehouses, stock movements
    banking/           # bank accounts, statements, reconciliation
    payroll/           # existing payroll and compensation workflows
    expenses/          # existing claims, approvals, reimbursements
    reports/           # trial balance, P&L, balance sheet, cash flow
    settings/          # users, roles, fiscal years, tax, country settings
  pages/               # route-level page components
  services/            # typed API clients
  types/               # shared frontend types
```

Add a persistent company switcher in the application shell. The active company is context for navigation and display, but it is never trusted as authorization: the API must verify that the signed-in user is a member of that company on every request.

### Backend

Keep Express and PostgreSQL. Split the current large route module into domain routers and services:

```text
backend/src/
  app.ts
  index.ts
  middleware/
    authenticate.ts
    require-company.ts
    require-permission.ts
    validate.ts
    error-handler.ts
  modules/
    identity/
    tenancy/
    companies/
    accounting/
      account-service.ts
      voucher-service.ts
      posting-service.ts
      ledger-service.ts
      period-service.ts
    sales/
    purchases/
    inventory/
    banking/
    payroll/
    expenses/
    tax/
    reports/
    audit/
  shared/
    db.ts
    decimal.ts
    idempotency.ts
    events.ts
    country-rules/
  migrations/
```

Use database transactions for every operation that changes business state and its journal impact. Use an outbox/event table for reliable downstream work such as notifications and report refreshes; never rely on an in-memory event alone for a financial posting.

## 4. Multi-company tenancy and access control

### Core identity model

- `users`: verified identity, email, display name, status, authentication-provider subject.
- `organizations`: customer/account container (tenant).
- `organization_memberships`: user-to-organization membership and organization-level role.
- `companies`: legal/accounting entity owned by an organization; country, legal name, registration identifiers, base currency, timezone, fiscal-year configuration, status.
- `company_memberships`: user-to-company membership.
- `roles`, `permissions`, `role_permissions`, `company_user_roles`: configurable roles and least-privilege permissions.
- `invitations`, `sessions` (if using app-managed sessions), `audit_logs`.

A single organization can own multiple companies; a user can belong to multiple organizations and companies. Company data must not be accessible merely because a user knows a record ID.

### Tenant isolation controls

- Include `organization_id` and/or `company_id` on all tenant-owned tables as appropriate.
- Enforce composite foreign keys where practical, e.g. (`company_id`, `account_id`) to prevent cross-company references.
- Require authenticated user + active company membership + specific permission on every protected route.
- Scope every SELECT/UPDATE/DELETE by authorized company ID. Never accept arbitrary company ownership from request bodies.
- Consider PostgreSQL Row-Level Security as defence in depth after application scoping is correct and tested. Set tenant context transaction-locally; do not use connection-persistent tenant state with pooled connections.
- Add automated cross-tenant isolation tests for every module.
- Use MFA for privileged roles, secure sessions, CSRF protection where cookie sessions are used, rate limits, secrets management, TLS, encrypted backups, and security event logging.

### Suggested roles

- Organization owner
- Company administrator
- Accountant
- Finance manager
- Payroll manager
- HR manager
- Inventory manager
- Sales operator
- Purchase operator
- Approver
- Auditor (read-only)
- Employee/self-service user

Use granular permissions such as `voucher.create`, `voucher.post`, `voucher.reverse`, `period.close`, `payroll.approve`, `tax.configure`, `inventory.adjust`, and `user.manage`. Separate maker and checker for sensitive operations; prohibit self-approval of one's own high-risk transaction.

## 5. Accounting domain model

### Core tables

| Table | Purpose |
|---|---|
| `accounting_periods` | Company financial year and open/closed period boundaries |
| `account_groups` | Hierarchical account classifications |
| `accounts` | Chart of accounts / ledgers, code, name, type, normal balance, control-account flags |
| `vouchers` | Header: company, voucher type/number, date, status, source module, reference, narration |
| `voucher_lines` | Account, debit, credit, currency, exchange rate, base-currency amounts, dimensions |
| `journal_entries` | Posted accounting event header and immutable posting metadata |
| `journal_lines` | Immutable debit/credit lines used by ledger and statements |
| `voucher_sequences` | Per-company, per-financial-year numbering sequences |
| `cost_centres` | Department, project, branch, team or other analysis dimensions |
| `cost_allocations` | Amount allocations from voucher lines to cost centres |
| `account_balances` | Optional rebuildable reporting projection; never primary source of truth |
| `audit_logs` | Actor, company, action, entity, before/after metadata, timestamp, request ID |

A posted voucher should create exactly one journal entry. Draft vouchers do not affect the general ledger. Enforce unique source event keys to prevent duplicate posting.

### Double-entry posting invariants

For each posted journal entry and each company/base currency:
- Total debits equal total credits exactly.
- At least two valid lines exist.
- Each line references an active account belonging to the same company.
- Amounts are non-negative; a line has either debit or credit, not both.
- Voucher date falls in an open accounting period.
- Currency and exchange-rate snapshots are stored with the transaction.
- Posting is atomic: voucher status, journal header, lines, sequence, audit and source linkage commit together.
- Posted lines are immutable. Corrections are reversals and replacement postings.
- A unique idempotency/source key prevents duplicate postings on retries.

Use `NUMERIC(20, 4)` or an appropriately reviewed precision for transactional amounts and a higher precision for FX rates. Currency minor-unit rounding is country/currency configuration, not a universal two-decimal assumption.

### Voucher types

First release:
- Journal
- Payment
- Receipt
- Contra / bank transfer
- Sales
- Purchase
- Credit note
- Debit note
- Opening balance
- Payroll accrual
- Expense accrual / reimbursement

Each voucher type should have validation, numbering, allowed account rules, source document linkage, approval policy, and posting logic.

### Financial reports

Derive reports from posted journal lines, not from manually maintained dashboard totals:
- Trial balance
- General ledger and account statement
- Profit and loss
- Balance sheet
- Cash flow (with configured mapping/classification)
- Day book / voucher register
- Receivables and payables ageing
- Cost-centre and department reports
- Tax summaries
- Payroll cost summary

Reports must support company, period/date range, comparative periods, dimensions, currency presentation, and drill-down to source vouchers.

## 6. Sales, purchases, receivables and payables

### Sales
- Customers and customer contacts
- Item/service lines, quantity, price, discounts, taxes
- Draft, approved, issued, partially paid, paid, overdue, cancelled/credited states
- Invoice numbering, due dates, attachments, credit notes
- Posting: debit accounts receivable; credit sales/revenue and tax payable as applicable.
- Receipt: debit cash/bank; credit accounts receivable.

### Purchases
- Suppliers and supplier contacts
- Purchase bills, line items, taxes, due dates, attachments
- Purchase returns and debit notes
- Posting: debit expense/asset/inventory and eligible input-tax account; credit accounts payable.
- Supplier payment: debit accounts payable; credit cash/bank.

Tax treatment must be configurable by country and transaction type and reviewed by a qualified accountant before production use.

## 7. Inventory domain

### Core tables
- `items`: SKU/code, name, item/service type, unit, tracking mode, active status.
- `units_of_measure` and `unit_conversions`.
- `item_groups`, `item_categories`.
- `warehouses` / `stock_locations`.
- `stock_documents` and `stock_movements`: immutable quantity movement history.
- `stock_lots` / `serial_numbers`: optional traceability.
- `inventory_cost_layers` or valuation records.
- `reorder_rules`, `stock_counts`, `stock_adjustments`.

### Inventory behaviour
- Support stock items and non-stock/service items.
- Support goods receipt, delivery, transfer, return, stock count, adjustment and opening stock.
- Keep quantity movements immutable; corrections use reversing movements.
- Select and document valuation method (recommended initial choice: moving weighted average; FIFO can be added as a separate supported policy). Do not silently mix methods.
- Prevent negative stock by default; make any exception an explicit company policy with audit.
- Store warehouse and cost-centre dimensions where relevant.
- Use transactional locking or deterministic stock-ledger sequencing to avoid race conditions.
- Reconcile inventory subledger value to the inventory control account.

Typical perpetual inventory posting:
- Purchase receipt: debit inventory; credit goods-received/payables clearing according to workflow.
- Sale/delivery: debit cost of goods sold; credit inventory, using the configured cost valuation.
- Sales invoice: debit receivable; credit revenue and output tax as applicable.
- Purchase returns, sales returns, write-offs and adjustments each need explicit accounting rules.

Do not let an inventory document post financial entries twice. Inventory movement and journal posting should share a transaction or an idempotent outbox workflow with reconciliation.

## 8. Payroll and expense integration

Retain the existing payroll calculation and approval workflow, but post accounting only after payroll is approved/finalized and a posting event is confirmed.

Example payroll accrual (illustrative only):
- Debit salary expense and employer-contribution expense.
- Credit net salary payable, employee deduction liabilities, and employer contribution liabilities.
- On actual salary settlement: debit salary payable; credit bank.

Expense workflow:
- Draft claim -> submitted -> approved/rejected -> reimbursable/accrued -> paid.
- Approved expenses map to expense or asset accounts, with recoverable tax only where supported by verified country rules.
- Reimbursement payment clears employee reimbursement payable; it must not book the expense a second time.

Provide company-specific ledger mappings for salary expense, allowances, employer contributions, tax/deduction liabilities, salary payable, expense categories, employee reimbursement payable, bank, and clearing accounts. Require accountant approval for mappings.

Keep payroll rule calculations jurisdiction-specific and effective-dated. Do not hardcode Nepal statutory rates in the shared engine or enable a country pack based only on example values.

## 9. Nepal-first country pack and global readiness

Separate global accounting mechanics from country-specific rules.

Suggested country-pack interface:
- Country code and supported status
- Currency and rounding rules
- Financial-year calendar and local date presentation
- Tax codes, tax rates, tax bases, exemptions, filing periods
- Invoice and document requirements
- Payroll statutory components and effective dates
- Withholding / TDS rules
- Local report formats and exports
- Validation metadata, source URL, publication/effective date, reviewed by, reviewed at, activation approval

Nepal pack workstream:
1. Verify applicable VAT, income tax/TDS, payroll, Social Security Fund, labour, invoice, record-retention and financial-year requirements using current primary sources.
2. Record source documents and exact effective dates in versioned rule records.
3. Have Nepal-qualified tax/accounting and payroll professionals review rules and test cases.
4. Keep unverified rules in draft and block production calculations/filings that depend on them.
5. Add export/report formats only after field-level requirements are confirmed.
6. Revalidate rules after each annual Finance Act or relevant legal update.

Other country packs remain disabled until the same review process is complete. The platform may support multiple currencies and countries architecturally without claiming legal compliance in every jurisdiction.

## 10. Banking and reconciliation

- Company bank/cash ledgers and payment methods.
- Manual payment/receipt vouchers in the first release.
- Bank statement import (CSV/OFX where suitable) with configurable column mapping.
- Match statement lines to vouchers, handle partial matches and fees, flag duplicates.
- Reconciliation periods, statement closing balance, book balance, outstanding items, reviewer and lock.
- Never label a payment as settled merely because a user created a payment voucher or a bank API accepted an instruction.
- Bank integrations are a later, separately approved project with provider eligibility, authorization, security and settlement-status verification.

## 11. API outline

Use versioned routes and a consistent envelope/error format. Example route families:

```text
/api/v1/auth/*
/api/v1/organizations
/api/v1/companies
/api/v1/companies/:companyId/members
/api/v1/companies/:companyId/periods
/api/v1/companies/:companyId/accounts
/api/v1/companies/:companyId/vouchers
/api/v1/companies/:companyId/journals
/api/v1/companies/:companyId/ledger
/api/v1/companies/:companyId/reports/*
/api/v1/companies/:companyId/customers
/api/v1/companies/:companyId/suppliers
/api/v1/companies/:companyId/sales-invoices
/api/v1/companies/:companyId/purchase-bills
/api/v1/companies/:companyId/items
/api/v1/companies/:companyId/warehouses
/api/v1/companies/:companyId/stock-documents
/api/v1/companies/:companyId/bank-accounts
/api/v1/companies/:companyId/reconciliations
/api/v1/companies/:companyId/payroll/*
/api/v1/companies/:companyId/expenses/*
```

Require an `Idempotency-Key` for financial posting endpoints. Validate request bodies with runtime schemas. Return decimal values as strings. Add pagination, filtering, stable sorting and request correlation IDs.

## 12. Database migration strategy

Use additive, ordered migrations. Never make the existing demo tables tenant-required in one destructive migration.

1. Add identity, organizations, companies, memberships, roles and permissions.
2. Create a migration/backfill script that creates a clearly labelled legacy organization/company and assigns existing legal entities, employees, expenses, payroll periods and exchange-rate settings to it. Preserve IDs and all existing values.
3. Add nullable `organization_id` / `company_id` columns and indexes first; validate backfill counts and relationships.
4. Add company-aware composite foreign keys and uniqueness constraints.
5. Add accounting periods, account groups, accounts, voucher headers/lines, journal entries/lines, sequences, audit and idempotency tables.
6. Add sales, purchases, customers, suppliers and tax configuration tables.
7. Add inventory items, warehouses, movements, valuation and reconciliation tables.
8. Refactor API reads/writes to require company scope; add tenant-isolation tests.
9. Only after data verification, add NOT NULL constraints and remove unsafe legacy access paths.
10. Provide tested backup, restore and rollback procedures. Test migrations on a production-like copy before deployment.

Do not auto-post historical payroll or expense records during backfill. Import them as legacy/unposted records unless an accountant explicitly approves a documented opening-balance conversion.

## 13. Delivery phases and acceptance criteria

### Phase 0 — Product and security foundation
- Confirm identity provider, tenant/company hierarchy, deployment environment, backup policy and product naming later.
- Add authentication, invitations, organization/company membership and role permissions.
- Company switcher and protected routes.
- Backfill legacy records safely.
- **Acceptance:** a user from Company A cannot read, change, export or infer Company B records, including by guessing IDs; automated tests prove this.

### Phase 1 — Accounting engine (highest priority)
- Company financial years and period locking.
- Chart of accounts and account groups.
- Voucher drafts, validation, approval and posting.
- Immutable journals, reversals, numbering, audit and idempotency.
- Trial balance and general ledger.
- **Acceptance:** every posted journal balances; duplicate retries cannot double-post; closed periods reject posting; posted entries cannot be edited/deleted; reversal history is traceable.

### Phase 2 — Core bookkeeping
- Payment, receipt, contra, journal and opening-balance vouchers.
- Cash/bank ledgers, day book, P&L, balance sheet and cash flow.
- CSV/PDF exports and drill-down.
- **Acceptance:** report totals reconcile to the trial balance and journal source data for tested scenarios.

### Phase 3 — Sales and purchases
- Customer/supplier masters, sales invoices, purchase bills, credit/debit notes, receivables/payables.
- Configurable taxes with draft/approved country rules.
- **Acceptance:** invoice/bill lifecycle creates the expected balanced postings exactly once; returns and partial settlements reconcile.

### Phase 4 — Inventory
- Item masters, units, warehouses, receipts, deliveries, transfers, returns, stock counts and adjustments.
- Moving weighted average valuation initially; inventory subledger reconciliation.
- **Acceptance:** quantity and value reports reconcile to stock movements and inventory control ledger; concurrency tests prevent double consumption or duplicate movements.

### Phase 5 — Payroll and expenses integration
- Map existing approved payroll and expense events to accounting.
- Posting preview, mapping validation, posting queue and reversal/repost workflow.
- **Acceptance:** payroll and expense costs appear once in the ledger; settlement clears liabilities without duplicate expenses.

### Phase 6 — Nepal production readiness
- Professionally reviewed Nepal tax, invoice, payroll and statutory rules.
- Country-specific reports/exports, effective-dated changes and test fixtures.
- **Acceptance:** qualified local reviewers sign off each activated rule set and reporting output; unreviewed rules cannot be activated.

### Phase 7 — Banking, controls and commercial readiness
- Statement import/reconciliation, maker-checker workflows, audit exports, operational monitoring, backups and restore drills.
- Load, security and penetration testing; support and onboarding workflows.
- **Acceptance:** reconciliation, access, restore, performance and security controls pass documented release gates.

## 14. Testing strategy

- Unit tests: decimal arithmetic, rounding, account validation, posting rules, tax-rule version selection, inventory valuation.
- Property tests: random balanced/unbalanced journal inputs; posting rejects every unbalanced case.
- Integration tests: PostgreSQL transactions, rollback, concurrency, idempotency, migrations and reversal.
- Tenant security tests: cross-company IDOR, export, search, attachment and report access.
- Workflow tests: invoice-to-receipt, bill-to-payment, goods receipt-to-stock, payroll accrual-to-payment, expense approval-to-reimbursement.
- Reconciliation tests: subledgers to control accounts, stock value to inventory ledger, report totals to trial balance.
- Frontend tests: company switching, permission-aware navigation, forms, voucher states and keyboard accessibility.
- End-to-end tests: a new organization creates two companies and completes independent accounting workflows without cross-company leakage.

## 15. Non-functional requirements and release controls

- Database backups with periodic restore drills.
- Structured logs, metrics, alerting and audit trail.
- Encryption in transit and at rest; managed secrets; least-privilege database roles.
- Rate limiting, request validation, safe file uploads, malware scanning for attachments.
- Data export and tenant offboarding/retention policies.
- No production tax/payroll use before jurisdictional review.
- No bank payment initiation in the first release.
- No public exposure of internal database or administrative services.
- Feature flags for country packs and high-risk workflows.
- Staging environment with masked test data; reviewed migrations and rollback plan.

## 16. Immediate next engineering tasks

1. Add a short architecture decision record for tenant hierarchy: organization -> company/legal entity.
2. Add identity and tenant schema migrations with a legacy data backfill.
3. Implement authentication and company-scoped authorization middleware before exposing new modules.
4. Design the accounting schema and posting service with immutable journal invariants.
5. Build chart of accounts, financial periods, vouchers, journal and trial balance as the first usable accounting slice.
6. Only then add sales, purchases, inventory and the accounting bridges from payroll/expenses.

## 17. Explicit non-goals for the first release

- Copying Tally's source code, visual assets, brand or protected interface.
- Claiming Nepal tax/payroll compliance before current law and professional review.
- Activating unreviewed international country packs.
- Initiating bank transfers or holding customer funds.
- Automatically converting historical demo data into posted accounting entries.
- Splitting the application into microservices before the modular monolith requires it.

---

**Implementation note:** This document is a target architecture and phased plan. It does not mean these features have been implemented. Each phase should be delivered in small reviewed pull requests with migration tests and a clear rollback path.
