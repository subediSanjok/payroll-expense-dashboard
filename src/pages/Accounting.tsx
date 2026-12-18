import { useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { Link, useLocation } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import { useAuth } from "../app/AuthContext";
import { api } from "../api";
import GeneralLedger from "./GeneralLedger";
import type {
  AccountingCompany,
  AccountingCostCentre,
  AccountingLedger,
  AccountingOverview,
  Department,
  LegalEntity,
  LedgerMapping
} from "../types";

const sourceCodes = [
  ["basic_salary", "Basic salary"],
  ["allowances", "Allowances"],
  ["bonuses", "Bonuses"],
  ["overtime", "Overtime"],
  ["employer_contributions", "Employer contributions"],
  ["employee_tax_deductions", "Employee tax deductions"],
  ["ssf_liabilities", "SSF liabilities"],
  ["salary_payable", "Salary payable"],
  ["travel_expenses", "Travel expenses"],
  ["office_expenses", "Office expenses"],
  ["employee_reimbursements", "Employee reimbursements"],
  ["bank_accounts", "Bank accounts"]
] as const;

const sections = {
  "/accounting/overview": "Accounting Overview",
  "/accounting/tally": "Tally Connection",
  "/accounting/chart-of-accounts": "Chart of Accounts",
  "/accounting/general-ledger": "General Ledger",
  "/accounting/ledger-mapping": "Ledger Mapping",
  "/accounting/cost-centres": "Cost Centres",
  "/accounting/payroll-vouchers": "Payroll Vouchers",
  "/accounting/expense-vouchers": "Expense Vouchers",
  "/accounting/synchronization-queue": "Synchronization Queue",
  "/accounting/reconciliation": "Reconciliation",
  "/accounting/sync-history": "Sync History",
  "/accounting/settings": "Accounting Settings"
} as const;

function errorText(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}

export default function Accounting() {
  const { pathname } = useLocation();
  const { session } = useAuth();
  const section = sections[pathname as keyof typeof sections] ?? sections["/accounting/overview"];
  const canManage = ["owner", "admin", "finance"].includes(session?.role ?? "");
  const [overview, setOverview] = useState<AccountingOverview | null>(null);
  const [companies, setCompanies] = useState<AccountingCompany[]>([]);
  const [entities, setEntities] = useState<LegalEntity[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [costCentres, setCostCentres] = useState<AccountingCostCentre[]>([]);
  const [ledgers, setLedgers] = useState<AccountingLedger[]>([]);
  const [mappings, setMappings] = useState<LedgerMapping[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [companyForm, setCompanyForm] = useState({ legalEntityId: "", tallyCompanyName: "", externalCompanyId: "" });
  const [costCentreForm, setCostCentreForm] = useState({ legalEntityId: "", departmentId: "", code: "", name: "" });
  const [mappingForm, setMappingForm] = useState({
    accountingLedgerId: "", sourceCode: "basic_salary", effectiveFrom: new Date().toISOString().slice(0, 10)
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.getAccountingOverview(),
      api.getAccountingCompanies(),
      api.getAccountingCostCentres(),
      api.getLegalEntities(),
      api.getDepartments()
    ]).then(([overviewResult, companyRows, centreRows, entityRows, departmentRows]) => {
      if (!active) return;
      setOverview(overviewResult);
      setCompanies(companyRows);
      setCostCentres(centreRows);
      setEntities(entityRows);
      setDepartments(departmentRows);
      setCompanyForm(current => ({
        ...current,
        legalEntityId: current.legalEntityId || entityRows[0]?.id || ""
      }));
      setCostCentreForm(current => ({
        ...current,
        legalEntityId: current.legalEntityId || entityRows[0]?.id || ""
      }));
      setSelectedCompanyId(current => current || companyRows[0]?.id || "");
      setError(null);
    }).catch(reason => {
      if (active) setError(errorText(reason, "Could not load accounting data"));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [session?.selectedWorkspaceId]);

  useEffect(() => {
    if (!selectedCompanyId) {
      setLedgers([]);
      setMappings([]);
      return;
    }
    let active = true;
    Promise.all([
      api.getAccountingLedgers(selectedCompanyId),
      api.getLedgerMappings(selectedCompanyId)
    ]).then(([ledgerRows, mappingRows]) => {
      if (active) {
        setLedgers(ledgerRows);
        setMappings(mappingRows);
      }
    }).catch(reason => {
      if (active) setError(errorText(reason, "Could not load ledger masters and mappings"));
    });
    return () => { active = false; };
  }, [selectedCompanyId]);

  const selectedEntityDepartments = useMemo(
    () => departments.filter(department => department.legalEntityId === costCentreForm.legalEntityId),
    [costCentreForm.legalEntityId, departments]
  );

  async function refreshFoundation() {
    const [overviewResult, companyRows, centreRows] = await Promise.all([
      api.getAccountingOverview(), api.getAccountingCompanies(), api.getAccountingCostCentres()
    ]);
    setOverview(overviewResult);
    setCompanies(companyRows);
    setCostCentres(centreRows);
    if (!selectedCompanyId && companyRows[0]) setSelectedCompanyId(companyRows[0].id);
  }

  async function submitCompany(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const company = await api.createAccountingCompany({
        ...companyForm,
        externalCompanyId: companyForm.externalCompanyId || null
      });
      setSelectedCompanyId(company.id);
      setCompanyForm(current => ({ ...current, tallyCompanyName: "", externalCompanyId: "" }));
      await refreshFoundation();
      setNotice("Accounting company registered. Tally identity remains unverified until the connector is configured.");
    } catch (reason) {
      setError(errorText(reason, "Could not register the accounting company"));
    }
  }

  async function submitCostCentre(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.createAccountingCostCentre({
        ...costCentreForm,
        departmentId: costCentreForm.departmentId || null
      });
      setCostCentreForm(current => ({ ...current, code: "", name: "" }));
      await refreshFoundation();
      setNotice("Cost centre created.");
    } catch (reason) {
      setError(errorText(reason, "Could not create the cost centre"));
    }
  }

  async function submitMapping(event: FormEvent) {
    event.preventDefault();
    if (!selectedCompanyId) return;
    setError(null);
    setNotice(null);
    try {
      const mapping = await api.createLedgerMapping({
        accountingCompanyId: selectedCompanyId,
        accountingLedgerId: mappingForm.accountingLedgerId,
        sourceCode: mappingForm.sourceCode,
        effectiveFrom: mappingForm.effectiveFrom
      });
      setMappings(current => [mapping, ...current]);
      setNotice("Draft mapping saved. It cannot be activated until its Tally ledger master is verified.");
    } catch (reason) {
      setError(errorText(reason, "Could not save the ledger mapping"));
    }
  }

  async function activateMapping(id: string) {
    setError(null);
    setNotice(null);
    try {
      const updated = await api.activateLedgerMapping(id);
      setMappings(current => current.map(mapping => mapping.id === id ? updated : mapping));
      setNotice("Ledger mapping activated.");
    } catch (reason) {
      setError(errorText(reason, "Could not activate the ledger mapping"));
    }
  }

  async function validateMapping(id: string) {
    setError(null);
    setNotice(null);
    try {
      const result = await api.validateLedgerMapping(id);
      setNotice(result.valid ? "Ledger mapping is valid." : result.issues.join(" "));
    } catch (reason) {
      setError(errorText(reason, "Could not validate the ledger mapping"));
    }
  }

  return (
    <div className="page-content accounting-page">
      <PageHeader
        eyebrow="ACCOUNTING"
        title={section}
        description="Accounting records and Tally synchronization are separate from payroll calculations."
      />
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}
      {loading ? <p className="loading" role="status">Loading accounting workspace…</p> : (
        <>
          {section === "Accounting Overview" && (
            <>
              <div className="accounting-stats">
                <article className="stat-card"><span>Registered companies</span><strong>{overview?.companyCount ?? 0}</strong></article>
                <article className="stat-card"><span>Imported ledger masters</span><strong>{overview?.ledgerCount ?? 0}</strong></article>
                <article className="stat-card"><span>Active mappings</span><strong>{overview?.activeMappingCount ?? 0}</strong></article>
                <article className="stat-card"><span>Open accounting periods</span><strong>{overview?.openPeriodCount ?? 0}</strong></article>
              </div>
              <section className="accounting-notice">
                <h3>Manual general-ledger journals are enabled</h3>
                <p>Payroll and expense voucher generation, Tally ledger verification, and synchronization remain disabled pending accountant and connector review.</p>
              </section>
              <CompanyRegistration
                canManage={canManage}
                entities={entities}
                companyForm={companyForm}
                setCompanyForm={setCompanyForm}
                onSubmit={submitCompany}
              />
            </>
          )}

          {section === "Tally Connection" && (
            <section className="accounting-notice">
              <h3>Connector not configured</h3>
              <p>No local endpoint, Tally credential, or live connection is stored. Confirm the installed TallyPrime version and host before installing the outbound-only connector.</p>
              {companies.length === 0
                ? <p>Register the intended Tally company from Accounting Overview after creating its legal entity.</p>
                : <ul>{companies.map(company => (
                  <li key={company.id}>{company.tallyCompanyName} — {company.identityStatus}; connection {company.connectionStatus}</li>
                ))}</ul>}
            </section>
          )}

          {section === "Chart of Accounts" && (
            <section className="panel accounting-panel">
              <div className="panel-heading">
                <div><h3>Imported Tally ledger masters</h3><p>Read-only mirror; no production ledgers are created here.</p></div>
                <CompanySelector companies={companies} value={selectedCompanyId} onChange={setSelectedCompanyId} />
              </div>
              {ledgers.length === 0
                ? <p className="accounting-empty">No ledger masters have been imported. Import is unavailable until a version-verified connector is installed.</p>
                : <div className="table-wrap"><table><thead><tr><th>Ledger</th><th>Group</th><th>Verification</th></tr></thead>
                  <tbody>{ledgers.map(ledger => <tr key={ledger.id}>
                    <td>{ledger.ledgerName}</td><td>{ledger.parentGroup ?? "—"}</td><td>{ledger.verificationStatus}</td>
                  </tr>)}</tbody></table></div>}
            </section>
          )}

          {section === "General Ledger" && (
            <GeneralLedger
              entities={entities}
              userId={session?.user.id ?? ""}
              role={session?.role ?? ""}
            />
          )}

          {section === "Ledger Mapping" && (
            <section className="panel accounting-panel">
              <div className="panel-heading">
                <div><h3>Ledger mappings</h3><p>Mappings are versioned and remain draft until the ledger master is verified.</p></div>
                <CompanySelector companies={companies} value={selectedCompanyId} onChange={setSelectedCompanyId} />
              </div>
              {canManage && selectedCompanyId && ledgers.length > 0 && (
                <form className="accounting-form" onSubmit={submitMapping}>
                  <label>Payroll or expense category
                    <select value={mappingForm.sourceCode} onChange={event => setMappingForm({ ...mappingForm, sourceCode: event.target.value })}>
                      {sourceCodes.map(([code, label]) => <option value={code} key={code}>{label}</option>)}
                    </select>
                  </label>
                  <label>Tally ledger
                    <select required value={mappingForm.accountingLedgerId} onChange={event => setMappingForm({ ...mappingForm, accountingLedgerId: event.target.value })}>
                      <option value="">Select a ledger master</option>
                      {ledgers.map(ledger => <option value={ledger.id} key={ledger.id}>{ledger.ledgerName} ({ledger.verificationStatus})</option>)}
                    </select>
                  </label>
                  <label>Effective from
                    <input type="date" required value={mappingForm.effectiveFrom} onChange={event => setMappingForm({ ...mappingForm, effectiveFrom: event.target.value })} />
                  </label>
                  <button className="accounting-button" type="submit">Save draft mapping</button>
                </form>
              )}
              {mappings.length === 0
                ? <p className="accounting-empty">No mappings saved for this company.</p>
                : <div className="table-wrap"><table><thead><tr><th>Category</th><th>Ledger</th><th>Version</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>{mappings.map(mapping => <tr key={mapping.id}>
                    <td>{sourceCodes.find(([code]) => code === mapping.sourceCode)?.[1] ?? mapping.sourceCode}</td>
                    <td>{mapping.ledgerName ?? ledgers.find(ledger => ledger.id === mapping.accountingLedgerId)?.ledgerName ?? "Unknown ledger"}</td>
                    <td>{mapping.mappingVersion}</td><td>{mapping.status}</td>
                    <td className="accounting-actions">
                      <button type="button" className="accounting-text-button" onClick={() => { void validateMapping(mapping.id); }}>Validate</button>
                      {canManage && mapping.status === "draft" && mapping.verificationStatus === "verified" &&
                        <button type="button" className="accounting-text-button" onClick={() => { void activateMapping(mapping.id); }}>Activate</button>}
                    </td>
                  </tr>)}</tbody></table></div>}
            </section>
          )}

          {section === "Cost Centres" && (
            <>
              {canManage && entities.length === 0 && <p className="notice-error" role="status">
                No legal entities are configured. <Link to="/settings">Add a legal entity in Settings</Link> before creating a cost centre.
              </p>}
              {!canManage && <p className="notice-error" role="status">
                Your role can view cost centres but cannot create them. Ask an owner, administrator, or finance user for access.
              </p>}
              {canManage && <section className="panel accounting-panel">
                <div className="panel-heading"><div><h3>Create cost centre</h3><p>Cost centres are scoped to a legal entity and optional department.</p></div></div>
                <form className="accounting-form" onSubmit={submitCostCentre}>
                  <label>Legal entity
                    <select required value={costCentreForm.legalEntityId} onChange={event => setCostCentreForm({ ...costCentreForm, legalEntityId: event.target.value, departmentId: "" })}>
                      <option value="">Select a legal entity</option>
                      {entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
                    </select>
                  </label>
                  <label>Department
                    <select value={costCentreForm.departmentId} onChange={event => setCostCentreForm({ ...costCentreForm, departmentId: event.target.value })}>
                      <option value="">No department</option>
                      {selectedEntityDepartments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
                    </select>
                  </label>
                  <label>Code<input required value={costCentreForm.code} onChange={event => setCostCentreForm({ ...costCentreForm, code: event.target.value })} /></label>
                  <label>Name<input required value={costCentreForm.name} onChange={event => setCostCentreForm({ ...costCentreForm, name: event.target.value })} /></label>
                  <button className="accounting-button" type="submit" disabled={!costCentreForm.legalEntityId}>Create cost centre</button>
                </form>
              </section>}
              <section className="panel accounting-panel">
                <div className="panel-heading"><div><h3>Cost centres</h3><p>{costCentres.length} configured</p></div></div>
                {costCentres.length === 0
                  ? <p className="accounting-empty">No cost centres are configured.</p>
                  : <div className="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th>Legal entity</th><th>Department</th><th>Status</th></tr></thead>
                    <tbody>{costCentres.map(centre => <tr key={centre.id}>
                      <td>{centre.code}</td><td>{centre.name}</td><td>{centre.legalEntityName ?? entities.find(entity => entity.id === centre.legalEntityId)?.name ?? "—"}</td>
                      <td>{centre.departmentName ?? "—"}</td><td>{centre.status}</td>
                    </tr>)}</tbody></table></div>}
              </section>
            </>
          )}

          {["Payroll Vouchers", "Expense Vouchers", "Synchronization Queue", "Reconciliation", "Sync History"].includes(section) && (
            <section className="accounting-notice">
              <h3>{section} are not enabled yet</h3>
              <p>This workflow is not enabled. Manual general-ledger journals are available; payroll and expense posting, the local Tally connector, synchronization, and reconciliation still require separate implementation and review.</p>
            </section>
          )}

          {section === "Accounting Settings" && (
            <section className="accounting-notice">
              <h3>Accounting policy setup is pending review</h3>
              <p>Automated payroll/expense posting and Tally synchronization stay disabled until an accountant approves mappings, templates, currency treatment, periods, and reversal policy.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function CompanySelector(props: {
  companies: AccountingCompany[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="accounting-company-selector">Tally company
      <select value={props.value} onChange={event => props.onChange(event.target.value)} disabled={props.companies.length === 0}>
        {props.companies.length === 0
          ? <option value="">No company registered</option>
          : props.companies.map(company => <option value={company.id} key={company.id}>{company.tallyCompanyName}</option>)}
      </select>
    </label>
  );
}

function CompanyRegistration(props: {
  canManage: boolean;
  entities: LegalEntity[];
  companyForm: { legalEntityId: string; tallyCompanyName: string; externalCompanyId: string };
  setCompanyForm: Dispatch<SetStateAction<{ legalEntityId: string; tallyCompanyName: string; externalCompanyId: string }>>;
  onSubmit: (event: FormEvent) => Promise<void>;
}) {
  if (!props.canManage) return null;
  return (
    <section className="panel accounting-panel">
      <div className="panel-heading"><div><h3>Register an accounting company</h3><p>Registration does not connect to Tally or create any ledger in Tally.</p></div></div>
      {props.entities.length === 0
        ? <p className="accounting-empty">Create a legal entity before registering its accounting company.</p>
        : <form className="accounting-form" onSubmit={props.onSubmit}>
          <label>Legal entity
            <select required value={props.companyForm.legalEntityId} onChange={event => props.setCompanyForm({ ...props.companyForm, legalEntityId: event.target.value })}>
              {props.entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name} ({entity.currencyCode})</option>)}
            </select>
          </label>
          <label>Tally company name<input required value={props.companyForm.tallyCompanyName} onChange={event => props.setCompanyForm({ ...props.companyForm, tallyCompanyName: event.target.value })} /></label>
          <label>External company ID (optional)<input value={props.companyForm.externalCompanyId} onChange={event => props.setCompanyForm({ ...props.companyForm, externalCompanyId: event.target.value })} /></label>
          <button className="accounting-button" type="submit">Register company</button>
        </form>}
    </section>
  );
}
