# API & Service Communication Contracts

The current application exposes a workspace-authenticated REST API for employee, payroll, expense, organization, compliance, accounting setup, payment-file, and reporting workflows. The browser calls the Express API synchronously; there is no deployed Tally connector, message broker, or asynchronous sync worker yet.

## Service Catalog

| Service | Port | Category | Purpose |
|---|---:|---|---|
| GlobalPay web client | 5173 (development) | API client | React application that calls the API with session cookies and workspace/CSRF headers. Production hosting is not specified in the repository. |
| GlobalPay API | 3001 (default) | API Layer / Business | Express REST API for authentication and payroll, employee, expense, organization, currency, compliance, payment, budget, country-module, and general-ledger workflows. |
| PostgreSQL | Configured externally | Infrastructure | Persistent business data, workspace isolation, audit events, and row-level security. No database port is specified in source. |

## API Endpoints Inventory

The inventory is grouped by route module because the API has more than 30 endpoints. Paths below are mounted under `/api` unless prefixed with `/api/auth`.

| Service | Method | Path | Request Type | Response Type |
|---|---|---|---|---|
| API / health | GET | `/api/health` | None | Health status; 200 or database error |
| Auth | POST | `/api/auth/bootstrap`, `/login`, `/invitations/accept`, `/password-reset/complete` | JSON request bodies | Session/authentication result; validation and auth errors |
| Auth | GET | `/api/auth/session`, `/mfa/status`, `/workspace`, `/members`, `/audit-events` | Session and optional query parameters | Session, workspace, membership, or audit-event JSON |
| Auth | POST | `/api/auth/mfa/enroll`, `/mfa/confirm`, `/logout`, `/workspaces`, `/invitations`, `/members/:userId/password-reset` | JSON request bodies | MFA, session, workspace, invitation, or password-reset result |
| Auth | PATCH | `/api/auth/workspace`, `/members/:userId/role` | JSON request bodies | Updated workspace or membership |
| Employees | GET | `/api/employees` | None | Employee list |
| Employees | POST | `/api/employees` | Employee JSON body | Employee; 201, 400, or domain error |
| Employees | PUT, DELETE | `/api/employees/:id` | Employee body for PUT; path ID for both | Updated/deleted result; 400/404 as applicable |
| Employees | PATCH | `/api/employees/:id/status` | Path ID and body | Retired operation; 410 |
| Expenses | GET | `/api/expenses` | None | Expense list with approval summary |
| Expenses | POST | `/api/expenses` | Expense JSON body | Created expense |
| Expenses | PUT, DELETE | `/api/expenses/:id` | Expense body for PUT; path ID for both | Updated/deleted result |
| Expenses | POST | `/api/expenses/:id/decision` | Approval decision body | Approval result |
| Expenses | PATCH | `/api/expenses/:id/status` | Path ID and body | Retired operation; 410 |
| Payroll | GET, POST | `/api/payroll/periods`, `/api/payroll/history` | Query or period JSON body | Period/history data |
| Payroll | GET, POST | `/api/payroll/periods/:id`, `/prepare-batch`, `/calculate`, `/submit`, `/approve`, `/reject`, `/adjustments`, `/final-settlements` | Path ID and operation-specific JSON body | Period, batch, calculation, adjustment, settlement, or decision result |
| Payroll | POST | `/api/payroll/batches/:id/lock`, `/submit`, `/approve`, `/reject`, `/payment-ledger` | Path ID and operation-specific JSON body | Batch state or payment-ledger result |
| Compensation | GET, POST | `/api/employees/:id/compensation-components` | Path ID; component JSON body for POST | Component list or created component |
| Compensation | PUT, POST, DELETE | `/api/compensation-components/:id`, `/review`, `/compensation-components/:id` | Path ID; update/review body as applicable | Updated/reviewed/deleted component |
| Budget | GET, POST, PUT, DELETE | `/api/budgets`, `/api/budgets/:id` | Query/body/path ID | Budget list or mutation result |
| Budget | GET | `/api/budgets/analysis` | Query parameters | Budget analysis |
| Organization | GET, POST | `/api/legal-entities`, `/api/departments` | Query or JSON body | Entity/department list or created record |
| Organization | PUT, DELETE | `/api/legal-entities/:id`, `/api/departments/:id` | Path ID and update body where applicable | Updated/deleted result |
| Compliance | GET, POST | `/api/compliance/tax-years`, `/api/compliance/rules` | Query or JSON body | Tax-year/rule list or created record |
| Compliance | POST | `/api/compliance/rules/:id/review`, `/approve` | Path ID and review/approval body | Rule lifecycle result |
| Compliance | GET | `/api/compliance/nepal/readiness` | None | Nepal readiness assessment |
| Currency | GET, PUT | `/api/reporting-currency` | None or currency JSON body | Current/update result |
| Currency | GET, POST | `/api/exchange-rates` | Query or exchange-rate JSON body | Rate list or created rate |
| Currency | POST | `/api/reporting-conversions` | Conversion JSON body | Converted reporting values |
| Payment adapter | GET, POST | `/api/payment-adapters` | None or adapter configuration body | Adapter list or configured adapter |
| Payment adapter | POST | `/api/payroll/batches/:id/payment-file/sandbox`, `/api/payroll/payment-files/:id/reconciliation` | Path ID; reconciliation file/body | Sandbox file metadata or reconciliation result |
| Country modules | GET, POST | `/api/country-modules`, `/api/country-modules/placeholders` | None or placeholder configuration body | Module registry or created placeholder |
| Accounting | GET | `/api/accounting/overview`, `/api/accounting/companies`, `/api/accounting/companies/:companyId/ledgers`, `/api/accounting/mappings`, `/api/accounting/cost-centres`, `/api/accounting/periods` | Optional company/entity query parameters | Workspace/entity-scoped counters or accounting master-data lists |
| Accounting | POST | `/api/accounting/companies`, `/api/accounting/mappings`, `/api/accounting/cost-centres`, `/api/accounting/periods` | Company, mapping, cost-centre, or period JSON body | Created master data; 400 on invalid input or 409 on duplicate/overlap |
| Accounting | PUT, DELETE | `/api/accounting/periods/:id` | Period JSON body for update; period ID for deletion | Open-period CRUD; edits/deletes are blocked when locked or journal/sequence-referenced |
| Accounting | POST | `/api/accounting/mappings/:id/validate`, `/api/accounting/mappings/:id/activate`, `/api/accounting/mappings/validate` | Mapping/company ID and optional body | Validation report or versioned mapping; activation requires a verified Tally ledger |
| General ledger | GET, POST, PUT, DELETE | `/api/accounting/general-ledger/account-groups`, `/api/accounting/general-ledger/accounts` | Company query parameter or group/account JSON body; resource ID for update/delete | Company-scoped account master CRUD; referenced groups/accounts cannot be removed or have accounting meaning changed |
| General ledger | GET, POST, PUT, DELETE | `/api/accounting/general-ledger/journals`, `/api/accounting/general-ledger/journals/:id` | Company query parameter or journal JSON body; create also requires `Idempotency-Key` | Journal register and balanced drafts; only draft journals can be edited/deleted |
| General ledger | POST | `/api/accounting/general-ledger/journals/:id/submit`, `/approve`, `/post` | Journal ID | State transition; review/post are independent from preparation |
| General ledger | GET | `/api/accounting/general-ledger/trial-balance` | Company ID and ordered from/to dates | Per-account and total debit/credit totals from posted lines |
| General ledger | POST | `/api/accounting/general-ledger/periods/:id/lock` | Accounting period ID | Permanent lock; blocked while unposted journals exist |
| Legacy demo operations | POST | `/api/payroll/run` | None | Retired operation; 410 |

Business endpoints require an authenticated session and are subject to workspace authorization. Invalid requests return client errors; missing records return 404 where handled; authorization failures return 401/403. No URL/header API versioning scheme is present.

## Management & Observability Endpoints

| Service | Endpoint | Custom Metrics (if any) |
|---|---|---|
| GlobalPay API | `GET /api/health` | None observed; checks database connectivity |
| GlobalPay API | `GET /api/auth/session` | None observed; session identity/status |
| GlobalPay API | `GET /api/auth/audit-events` | None observed; authorized audit history |

No Prometheus, OpenTelemetry, or other custom metrics endpoint was found.

## DTOs & Contracts

The TypeScript code uses inline request/response shapes and normalizers rather than a generated OpenAPI contract or a centralized DTO package. Employee, expense, payroll period/batch, compensation component, compliance rule, accounting company, ledger, mapping, cost centre, account group, general-ledger account, journal, trial-balance, accounting period, payment adapter, exchange-rate, legal-entity, department, workspace, membership, and audit-event shapes are service-level API models. Most are mutable JSON objects; no gateway aggregation DTOs are present. Monetary journal values are accepted and returned as decimal strings. The API serializes JSON through Express; no custom serializer configuration was found. There is no OpenAPI/Swagger, GraphQL, or protobuf schema in the inspected project.

The accounting schema now includes Tally connection, voucher, connector, synchronization, and reconciliation records, but those are not yet exposed as posting/sync APIs. The current system has no connector import, external Tally communication, voucher generation, or reconciliation workflow; those contracts must not be inferred from the sandbox bank-file adapter.

## Communication Patterns

- The browser uses synchronous HTTP requests to the Express API with `credentials: include`, `X-Workspace-Id`, and a CSRF header when required.
- The API performs synchronous PostgreSQL queries; request-scoped workspace and role context is applied through a tenant-aware database pool and PostgreSQL RLS.
- General-ledger posting uses a database transaction and synchronous PostgreSQL triggers for state transitions, double-entry balance checks, per-period numbering, open-period enforcement, and posted-entry immutability. Preparers cannot approve or post their own journals. Trial-balance totals are derived from posted journal lines only.
- Journal preparation is available to authorized finance roles; approval and posting are separately gated to approvers, with the database enforcing maker-checker separation. Accounting data is scoped by workspace and legal entity (the accounting company); company-specific role assignment is not implemented yet.
- The API has no service discovery, gateway aggregation, message broker, circuit breaker, or general retry policy. Accounting setup endpoints are synchronous CRUD/validation. Although the database now has sync-queue schema, no sync worker or Tally communication is implemented. Payment-file endpoints are current synchronous sandbox workflows, not an accounting sync queue.
- API authentication uses server-managed sessions; authorization is enforced in API middleware by workspace role, with PostgreSQL RLS providing an additional data boundary. Production HSTS is set by the API, but the TLS termination/deployment topology is not defined by the repository.
- A future Tally connector must be a separate trust boundary. It should establish authenticated outbound HTTPS to GlobalPay and poll/claim tenant-scoped jobs; only the local connector may call a loopback/private Tally XML endpoint. The Tally HTTP port must never be exposed to the public internet.
- The future sync contract must distinguish request delivery from Tally-confirmed import, validate Tally's application-level XML response and verify the imported voucher where possible. An ambiguous timeout must enter investigation/lookup state instead of blind retry.

## Service Technology Matrix

| Service | Web | Data Access | Discovery | Gateway | Health | Cache | Metrics |
|---|---|---|---|---|---|---|---|
| GlobalPay web client | React / Vite | REST API | None | None | None found | None found | None found |
| GlobalPay API | Express / Node.js | PostgreSQL via `pg` | None | None | `/api/health` | None found | None found |
| PostgreSQL | N/A | PostgreSQL | N/A | N/A | API connectivity check | N/A | None found |

## Service Communication Sequence

<!-- mermaid-checked: every participant uses `participant Id as "Label"`, no \n in aliases/messages/notes, every alt/opt/loop closed by end, no `:` inside any alias -->
```mermaid
sequenceDiagram
    participant Browser as "GlobalPay Web Client"
    participant API as "Express API"
    participant Auth as "Session and RBAC Middleware"
    participant DB as "PostgreSQL with RLS"

    Browser->>API: HTTPS request with session and workspace headers
    API->>Auth: Authenticate session and authorize role
    alt Request authorized
        Auth-->>API: Principal and workspace context
        API->>DB: Execute tenant-scoped query
        DB-->>API: Rows or transaction result
        opt General ledger posting
            Browser->>API: POST journal approve as independent reviewer
            API->>DB: Record reviewer and approved state
            DB-->>API: Approved journal
            Browser->>API: POST approved journal
            API->>DB: Validate balance and open period before posting
            DB-->>API: Commit immutable journal and assign number
        end
        API-->>Browser: JSON response
    else Authentication or authorization rejected
        Auth-->>Browser: 401 or 403 JSON error
    end
```
