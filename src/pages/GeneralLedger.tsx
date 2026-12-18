import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import type {
  AccountingPeriod,
  GeneralLedgerAccount,
  GeneralLedgerAccountGroup,
  GeneralLedgerJournal,
  GeneralLedgerJournalDraft,
  LegalEntity,
  TrialBalance
} from "../types";

type Props = {
  entities: LegalEntity[];
  userId: string;
  role: string;
};

const accountTypes: GeneralLedgerAccountGroup["accountType"][] = [
  "asset", "liability", "equity", "income", "expense"
];

type JournalLineForm = GeneralLedgerJournalDraft["lines"][number];

function blankJournalLine(side: "debit" | "credit"): JournalLineForm {
  return {
    accountId: "",
    description: "",
    debitAmount: side === "debit" ? "" : "0",
    creditAmount: side === "credit" ? "" : "0"
  };
}

function messageFrom(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function localDate(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function createIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export default function GeneralLedger({ entities, userId, role }: Props) {
  const [legalEntityId, setLegalEntityId] = useState("");
  const [groups, setGroups] = useState<GeneralLedgerAccountGroup[]>([]);
  const [accounts, setAccounts] = useState<GeneralLedgerAccount[]>([]);
  const [periods, setPeriods] = useState<AccountingPeriod[]>([]);
  const [journals, setJournals] = useState<GeneralLedgerJournal[]>([]);
  const [trialBalance, setTrialBalance] = useState<TrialBalance | null>(null);
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(localDate(new Date()));
  const [groupForm, setGroupForm] = useState({
    code: "", name: "", parentGroupId: "", accountType: "asset" as GeneralLedgerAccountGroup["accountType"]
  });
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [accountForm, setAccountForm] = useState({
    code: "", name: "", accountType: "asset" as GeneralLedgerAccountGroup["accountType"], accountGroupId: ""
  });
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [journalForm, setJournalForm] = useState({
    accountingPeriodId: "", accountingDate: localDate(new Date()), narration: "",
    lines: [blankJournalLine("debit"), blankJournalLine("credit")]
  });
  const [editingJournalId, setEditingJournalId] = useState<string | null>(null);
  const [periodForm, setPeriodForm] = useState({ name: "", startDate: "", endDate: "" });
  const [editingPeriodId, setEditingPeriodId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingJournal, setSavingJournal] = useState(false);
  const [journalIdempotencyKey, setJournalIdempotencyKey] = useState(createIdempotencyKey);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const canManage = ["owner", "admin", "finance"].includes(role);
  const canReview = ["owner", "admin", "approver"].includes(role);
  const eligibleGroups = useMemo(
    () => groups.filter(group => group.status === "active" && group.accountType === accountForm.accountType),
    [accountForm.accountType, groups]
  );
  const eligiblePeriods = useMemo(
    () => periods.filter(period => period.legalEntityId === legalEntityId && period.status === "open"),
    [legalEntityId, periods]
  );
  const activeAccounts = useMemo(
    () => accounts.filter(account => account.legalEntityId === legalEntityId && account.status === "active"),
    [accounts, legalEntityId]
  );

  useEffect(() => {
    if (!legalEntityId && entities[0]) setLegalEntityId(entities[0].id);
  }, [entities, legalEntityId]);

  useEffect(() => {
    if (!legalEntityId) {
      setGroups([]);
      setAccounts([]);
      setPeriods([]);
      setJournals([]);
      setTrialBalance(null);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      api.getGeneralLedgerAccountGroups(legalEntityId),
      api.getGeneralLedgerAccounts(legalEntityId),
      api.getAccountingPeriods(legalEntityId),
      api.getGeneralLedgerJournals(legalEntityId)
    ]).then(([groupRows, accountRows, periodRows, journalRows]) => {
      if (!active) return;
      setGroups(groupRows);
      setAccounts(accountRows);
      setPeriods(periodRows);
      setJournals(journalRows);
      setJournalForm(current => ({
        ...current,
        accountingPeriodId: periodRows.find(period => period.legalEntityId === legalEntityId && period.status === "open")?.id ?? ""
      }));
      setError(null);
    }).catch(reason => {
      if (active) setError(messageFrom(reason));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [legalEntityId]);

  async function saveGroup(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const input = { legalEntityId, ...groupForm };
      if (editingGroupId) {
        const updated = await api.updateGeneralLedgerAccountGroup(editingGroupId, input);
        setGroups(rows => rows.map(group => group.id === updated.id ? updated : group));
        setNotice("Account group updated.");
      } else {
        const created = await api.createGeneralLedgerAccountGroup(input);
        setGroups(rows => [...rows, created]);
        setNotice("Account group created.");
      }
      setEditingGroupId(null);
      setGroupForm(current => ({ ...current, code: "", name: "", parentGroupId: "" }));
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function saveAccount(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const input = {
        legalEntityId,
        accountGroupId: accountForm.accountGroupId,
        code: accountForm.code,
        name: accountForm.name,
        accountType: accountForm.accountType
      };
      if (editingAccountId) {
        const updated = await api.updateGeneralLedgerAccount(editingAccountId, input);
        setAccounts(rows => rows.map(account => account.id === updated.id ? {
          ...updated,
          groupName: groups.find(group => group.id === updated.accountGroupId)?.name ?? null
        } : account));
        setNotice("Account updated.");
      } else {
        const created = await api.createGeneralLedgerAccount(input);
        setAccounts(rows => [...rows, {
          ...created,
          groupName: groups.find(group => group.id === created.accountGroupId)?.name ?? null
        }]);
        setNotice("Account created.");
      }
      setEditingAccountId(null);
      setAccountForm(current => ({ ...current, code: "", name: "" }));
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function savePeriod(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const input = { legalEntityId, ...periodForm };
      if (editingPeriodId) {
        const updated = await api.updateAccountingPeriod(editingPeriodId, input);
        setPeriods(rows => rows.map(period => period.id === updated.id ? updated : period));
        setNotice("Accounting period updated.");
      } else {
        const created = await api.createAccountingPeriod(input);
        setPeriods(rows => [created, ...rows]);
        setJournalForm(current => ({ ...current, accountingPeriodId: created.id }));
        setNotice("Accounting period created.");
      }
      setEditingPeriodId(null);
      setPeriodForm({ name: "", startDate: "", endDate: "" });
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function deleteGroup(group: GeneralLedgerAccountGroup) {
    if (!globalThis.confirm(`Delete account group "${group.name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteGeneralLedgerAccountGroup(group.id);
      setGroups(rows => rows.filter(row => row.id !== group.id));
      setAccountForm(current => current.accountGroupId === group.id
        ? { ...current, accountGroupId: "" }
        : current);
      if (editingGroupId === group.id) {
        setEditingGroupId(null);
        setGroupForm({ code: "", name: "", parentGroupId: "", accountType: "asset" });
      }
      setNotice("Account group deleted.");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function deleteAccount(account: GeneralLedgerAccount) {
    if (!globalThis.confirm(`Delete account "${account.name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteGeneralLedgerAccount(account.id);
      setAccounts(rows => rows.filter(row => row.id !== account.id));
      if (editingAccountId === account.id) {
        setEditingAccountId(null);
        setAccountForm({ code: "", name: "", accountType: "asset", accountGroupId: "" });
      }
      setNotice("Account deleted.");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function deletePeriod(period: AccountingPeriod) {
    if (!globalThis.confirm(`Delete open accounting period "${period.name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteAccountingPeriod(period.id);
      setPeriods(rows => rows.filter(row => row.id !== period.id));
      setJournalForm(current => current.accountingPeriodId === period.id
        ? { ...current, accountingPeriodId: "" }
        : current);
      if (editingPeriodId === period.id) {
        setEditingPeriodId(null);
        setPeriodForm({ name: "", startDate: "", endDate: "" });
      }
      setNotice("Accounting period deleted.");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function lockPeriod(id: string) {
    setError(null);
    setNotice(null);
    try {
      const updated = await api.lockAccountingPeriod(id);
      setPeriods(rows => rows.map(period => period.id === id ? { ...period, ...updated } : period));
      setNotice("Accounting period locked.");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function saveJournal(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setSavingJournal(true);
    try {
      const input: GeneralLedgerJournalDraft = {
        legalEntityId,
        accountingPeriodId: journalForm.accountingPeriodId,
        accountingDate: journalForm.accountingDate,
        narration: journalForm.narration,
        lines: journalForm.lines.map(line => ({
          ...line,
          description: line.description.trim() || journalForm.narration
        }))
      };
      const journal = editingJournalId
        ? await api.updateGeneralLedgerJournal(editingJournalId, input)
        : await api.createGeneralLedgerJournal(input, journalIdempotencyKey);
      setJournals(rows => [journal, ...rows.filter(row => row.id !== journal.id)]);
      setJournalForm(current => ({
        ...current,
        narration: "",
        lines: [blankJournalLine("debit"), blankJournalLine("credit")]
      }));
      setEditingJournalId(null);
      setJournalIdempotencyKey(createIdempotencyKey());
      setNotice(editingJournalId ? "Journal draft updated." : "Journal draft created. Submit it for independent review.");
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setSavingJournal(false);
    }
  }

  function editGroup(group: GeneralLedgerAccountGroup) {
    setEditingGroupId(group.id);
    setGroupForm({
      code: group.code, name: group.name, parentGroupId: group.parentGroupId ?? "", accountType: group.accountType
    });
  }

  function editAccount(account: GeneralLedgerAccount) {
    setEditingAccountId(account.id);
    setAccountForm({
      code: account.code, name: account.name, accountType: account.accountType, accountGroupId: account.accountGroupId
    });
  }

  function editPeriod(period: AccountingPeriod) {
    setEditingPeriodId(period.id);
    setPeriodForm({ name: period.name, startDate: period.startDate, endDate: period.endDate });
  }

  function editJournal(journal: GeneralLedgerJournal) {
    setEditingJournalId(journal.id);
    setJournalForm({
      accountingPeriodId: journal.accountingPeriodId,
      accountingDate: journal.accountingDate,
      narration: journal.narration,
      lines: journal.lines.map(line => ({
        accountId: line.accountId,
        description: line.description,
        debitAmount: line.debitAmount,
        creditAmount: line.creditAmount
      }))
    });
  }

  async function deleteJournal(journal: GeneralLedgerJournal) {
    if (!globalThis.confirm(`Delete draft journal "${journal.narration}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteGeneralLedgerJournal(journal.id);
      setJournals(rows => rows.filter(row => row.id !== journal.id));
      if (editingJournalId === journal.id) {
        setEditingJournalId(null);
        setJournalForm(current => ({
          ...current,
          narration: "",
          lines: [blankJournalLine("debit"), blankJournalLine("credit")]
        }));
      }
      setNotice("Draft journal deleted.");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function updateJournal(action: "submit" | "approve" | "post", id: string) {
    setError(null);
    setNotice(null);
    try {
      const updated = action === "submit"
        ? await api.submitGeneralLedgerJournal(id)
        : action === "approve"
          ? await api.approveGeneralLedgerJournal(id)
          : await api.postGeneralLedgerJournal(id);
      setJournals(rows => rows.map(journal => journal.id === id ? updated : journal));
      setNotice(`Journal ${action === "submit" ? "submitted for review" : `${action}ed`}.`);
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  async function loadTrialBalance(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const result = await api.getGeneralLedgerTrialBalance(legalEntityId, from, to);
      setTrialBalance(result);
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }

  return (
    <div className="accounting-engine">
      {error && <p className="notice-error" role="alert">{error}</p>}
      {notice && <p className="notice-success" role="status">{notice}</p>}
      {!canManage && <p className="notice-error" role="status">
        Your role can view the general ledger but cannot create or edit accounting records. Ask an owner, administrator, or finance user for access.
      </p>}
      {canManage && entities.length === 0 && <p className="notice-error" role="status">
        No legal entities are configured. <Link to="/settings">Add a legal entity in Settings</Link> before creating periods, groups, accounts, or journals.
      </p>}
      <section className="panel accounting-panel">
        <div className="panel-heading">
          <div><h3>Company ledger</h3><p>Each legal entity has its own chart of accounts and journal sequence.</p></div>
          <label>Company
            <select aria-label="Company" value={legalEntityId} onChange={event => {
              setLegalEntityId(event.target.value);
              setTrialBalance(null);
              setJournalForm(current => ({
                ...current,
                accountingPeriodId: "",
                lines: [blankJournalLine("debit"), blankJournalLine("credit")]
              }));
              setJournalIdempotencyKey(createIdempotencyKey());
              setAccountForm(current => ({ ...current, accountGroupId: "" }));
              setEditingGroupId(null);
              setEditingAccountId(null);
              setEditingPeriodId(null);
              setEditingJournalId(null);
            }}>
              {entities.map(entity => <option value={entity.id} key={entity.id}>{entity.name}</option>)}
            </select>
          </label>
        </div>
        {loading && <p className="loading" role="status">Loading company ledger…</p>}
      </section>

      {canManage && (
        <section className="panel accounting-panel">
          <h3>Accounting periods</h3>
          <p>Periods must be configured and reviewed for each company. Locking is permanent and requires all journals to be posted.</p>
          <form className="accounting-form" onSubmit={savePeriod}>
            <label>Name<input required maxLength={120} value={periodForm.name} onChange={event => setPeriodForm({ ...periodForm, name: event.target.value })} /></label>
            <label>Start date<input required type="date" value={periodForm.startDate} onChange={event => setPeriodForm({ ...periodForm, startDate: event.target.value })} /></label>
            <label>End date<input required type="date" value={periodForm.endDate} onChange={event => setPeriodForm({ ...periodForm, endDate: event.target.value })} /></label>
            <button className="accounting-button" type="submit" disabled={!legalEntityId}>
              {editingPeriodId ? "Save period" : "Create open period"}
            </button>
            {editingPeriodId && <button type="button" className="accounting-text-button" onClick={() => {
              setEditingPeriodId(null);
              setPeriodForm({ name: "", startDate: "", endDate: "" });
            }}>Cancel</button>}
          </form>
          {periods.filter(period => period.legalEntityId === legalEntityId).length > 0 && (
            <div className="table-wrap"><table><thead><tr><th>Period</th><th>Dates</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>{periods.filter(period => period.legalEntityId === legalEntityId).map(period => <tr key={period.id}>
                <td>{period.name}</td><td>{period.startDate} – {period.endDate}</td><td>{period.status}</td>
                <td className="accounting-actions">
                  {period.status === "open" && <>
                    {!journals.some(journal => journal.accountingPeriodId === period.id) && <>
                      <button type="button" className="accounting-text-button" onClick={() => editPeriod(period)}>Edit</button>
                      <button type="button" className="accounting-text-button" onClick={() => { void deletePeriod(period); }}>Delete</button>
                    </>}
                    <button type="button" className="accounting-text-button" onClick={() => { void lockPeriod(period.id); }}>Lock period</button>
                  </>}
                </td>
              </tr>)}</tbody></table></div>
          )}
        </section>
      )}

      {canManage && (
        <section className="panel accounting-panel">
          <h3>Chart of accounts setup</h3>
          <div className="accounting-form">
            <form onSubmit={saveGroup}>
              <h4>{editingGroupId ? "Edit account group" : "Create account group"}</h4>
              <label>Type
                <select value={groupForm.accountType} onChange={event => setGroupForm({
                  ...groupForm, accountType: event.target.value as GeneralLedgerAccountGroup["accountType"]
                })}>
                  {accountTypes.map(type => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label>Parent group
                <select value={groupForm.parentGroupId} onChange={event => setGroupForm({ ...groupForm, parentGroupId: event.target.value })}>
                  <option value="">No parent</option>
                  {groups.filter(group => group.legalEntityId === legalEntityId &&
                    group.status === "active" && group.accountType === groupForm.accountType &&
                    group.id !== editingGroupId).map(group => (
                    <option key={group.id} value={group.id}>{group.code} · {group.name}</option>
                  ))}
                </select>
              </label>
              <label>Code<input required maxLength={40} value={groupForm.code} onChange={event => setGroupForm({ ...groupForm, code: event.target.value })} /></label>
              <label>Name<input required maxLength={120} value={groupForm.name} onChange={event => setGroupForm({ ...groupForm, name: event.target.value })} /></label>
              <button className="accounting-button" type="submit" disabled={!legalEntityId}>
                {editingGroupId ? "Save group" : "Create group"}
              </button>
              {!legalEntityId && <p className="form-help" role="status">Select or configure a legal entity first.</p>}
              {editingGroupId && <button type="button" className="accounting-text-button" onClick={() => {
                setEditingGroupId(null);
                setGroupForm({ code: "", name: "", parentGroupId: "", accountType: "asset" });
              }}>Cancel</button>}
            </form>
            <form onSubmit={saveAccount}>
              <h4>{editingAccountId ? "Edit ledger account" : "Create ledger account"}</h4>
              <label>Type
                <select value={accountForm.accountType} onChange={event => setAccountForm({
                  ...accountForm, accountType: event.target.value as GeneralLedgerAccountGroup["accountType"], accountGroupId: ""
                })}>
                  {accountTypes.map(type => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label>Account group
                <select required value={accountForm.accountGroupId} onChange={event => setAccountForm({ ...accountForm, accountGroupId: event.target.value })}>
                  <option value="">Select a group</option>
                  {eligibleGroups.map(group => <option key={group.id} value={group.id}>{group.code} · {group.name}</option>)}
                </select>
              </label>
              <label>Code<input required maxLength={40} value={accountForm.code} onChange={event => setAccountForm({ ...accountForm, code: event.target.value })} /></label>
              <label>Name<input required maxLength={120} value={accountForm.name} onChange={event => setAccountForm({ ...accountForm, name: event.target.value })} /></label>
              <button className="accounting-button" type="submit" disabled={!legalEntityId || !accountForm.accountGroupId}>
                {editingAccountId ? "Save account" : "Create account"}
              </button>
              {legalEntityId && !accountForm.accountGroupId && (
                <p className="form-help" role="status">Create or select an active account group of the same type first.</p>
              )}
              {editingAccountId && <button type="button" className="accounting-text-button" onClick={() => {
                setEditingAccountId(null);
                setAccountForm({ code: "", name: "", accountType: "asset", accountGroupId: "" });
              }}>Cancel</button>}
            </form>
          </div>
          {groups.length > 0 && <div className="table-wrap"><table><thead><tr><th>Group code</th><th>Name</th><th>Type</th><th>Action</th></tr></thead>
            <tbody>{groups.filter(group => group.legalEntityId === legalEntityId).map(group => <tr key={group.id}>
              <td>{group.code}</td><td>{group.name}</td><td>{group.accountType}</td>
              <td className="accounting-actions">
                <button type="button" className="accounting-text-button" onClick={() => editGroup(group)}>Edit</button>
                <button type="button" className="accounting-text-button" onClick={() => { void deleteGroup(group); }}>Delete</button>
              </td>
            </tr>)}</tbody></table></div>}
        </section>
      )}

      <section className="panel accounting-panel">
        <div className="panel-heading"><div><h3>Chart of accounts</h3><p>{accounts.length} accounts · {groups.length} groups</p></div></div>
        {accounts.length === 0
          ? <p className="accounting-empty">No native ledger accounts have been configured for this company.</p>
          : <div className="table-wrap"><table><thead><tr><th>Code</th><th>Name</th><th>Group</th><th>Type</th><th>Status</th>{canManage && <th>Action</th>}</tr></thead>
            <tbody>{accounts.map(account => <tr key={account.id}>
              <td>{account.code}</td><td>{account.name}</td><td>{account.groupName ?? "—"}</td><td>{account.accountType}</td><td>{account.status}</td>
              {canManage && <td className="accounting-actions">
                <button type="button" className="accounting-text-button" onClick={() => editAccount(account)}>Edit</button>
                <button type="button" className="accounting-text-button" onClick={() => { void deleteAccount(account); }}>Delete</button>
              </td>}
            </tr>)}</tbody></table></div>}
      </section>

      {canManage && (
        <section className="panel accounting-panel">
          <h3>Manual journal draft</h3>
          <p>Creates a balanced, company-currency draft. Approval and posting are separate actions.</p>
          <form className="accounting-form" onSubmit={saveJournal}>
            <label>Open accounting period
              <select required value={journalForm.accountingPeriodId} onChange={event => setJournalForm({ ...journalForm, accountingPeriodId: event.target.value })}>
                <option value="">Select a period</option>
                {eligiblePeriods.map(period => <option value={period.id} key={period.id}>{period.name} ({period.startDate} – {period.endDate})</option>)}
              </select>
            </label>
            <label>Accounting date<input required type="date" value={journalForm.accountingDate} onChange={event => setJournalForm({ ...journalForm, accountingDate: event.target.value })} /></label>
            <label>Narration<input required maxLength={500} value={journalForm.narration} onChange={event => setJournalForm(current => ({
              ...current,
              narration: event.target.value,
              lines: current.lines.map(line => line.description.trim()
                ? line
                : { ...line, description: event.target.value })
            }))} /></label>
            <div className="accounting-journal-lines">
              <h4>Journal lines</h4>
              {journalForm.lines.map((line, index) => <div className="accounting-form" key={index}>
                <label>Account
                  <select required value={line.accountId} onChange={event => setJournalForm(current => ({
                    ...current,
                    lines: current.lines.map((item, lineIndex) => lineIndex === index
                      ? { ...item, accountId: event.target.value }
                      : item)
                  }))}>
                    <option value="">Select account</option>
                    {activeAccounts.map(account => <option value={account.id} key={account.id}>{account.code} · {account.name}</option>)}
                  </select>
                </label>
                <label>Description<input maxLength={240} value={line.description} onChange={event => setJournalForm(current => ({
                  ...current,
                  lines: current.lines.map((item, lineIndex) => lineIndex === index
                    ? { ...item, description: event.target.value }
                    : item)
                }))} /></label>
                <label>Debit<input required type="number" min="0" step="0.0001" value={line.debitAmount} onChange={event => setJournalForm(current => ({
                  ...current,
                  lines: current.lines.map((item, lineIndex) => lineIndex === index
                    ? { ...item, debitAmount: event.target.value }
                    : item)
                }))} /></label>
                <label>Credit<input required type="number" min="0" step="0.0001" value={line.creditAmount} onChange={event => setJournalForm(current => ({
                  ...current,
                  lines: current.lines.map((item, lineIndex) => lineIndex === index
                    ? { ...item, creditAmount: event.target.value }
                    : item)
                }))} /></label>
                {journalForm.lines.length > 2 && <button type="button" className="accounting-text-button" onClick={() => setJournalForm(current => ({
                  ...current,
                  lines: current.lines.filter((_, lineIndex) => lineIndex !== index)
                }))}>Remove line</button>}
              </div>)}
              {journalForm.lines.length < 100 && <button type="button" className="accounting-text-button" onClick={() => setJournalForm(current => ({
                ...current,
                lines: [...current.lines, blankJournalLine("debit")]
              }))}>Add line</button>}
            </div>
            <button className="accounting-button" type="submit" disabled={savingJournal || !eligiblePeriods.length || activeAccounts.length < 2}>
              {editingJournalId ? "Save draft" : "Create draft journal"}
            </button>
            {!eligiblePeriods.length && <p className="form-help" role="status">Create an open accounting period for this company first.</p>}
            {eligiblePeriods.length > 0 && activeAccounts.length < 2 && (
              <p className="form-help" role="status">Create at least two active accounts before preparing a journal.</p>
            )}
            {editingJournalId && <button type="button" className="accounting-text-button" onClick={() => {
              setEditingJournalId(null);
              setJournalForm(current => ({
                ...current,
                narration: "",
                lines: [blankJournalLine("debit"), blankJournalLine("credit")]
              }));
            }}>Cancel</button>}
          </form>
        </section>
      )}

      <section className="panel accounting-panel">
        <div className="panel-heading"><div><h3>Journal register</h3><p>Posted entries are immutable. A reversal workflow is a remaining implementation task.</p></div></div>
        {journals.length === 0
          ? <p className="accounting-empty">No journals have been recorded for this company.</p>
          : <div className="table-wrap"><table><thead><tr><th>Date</th><th>Number</th><th>Narration</th><th>Lines</th><th>Debits</th><th>Credits</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>{journals.map(journal => <tr key={journal.id}>
              <td>{journal.accountingDate}</td><td>{journal.journalNumber ?? "Draft"}</td><td>{journal.narration}</td>
              <td><details><summary>View {journal.lines.length} lines</summary>
                <ul>{journal.lines.map((line, index) => <li key={`${journal.id}-${index}`}>
                  {line.accountCode} · {line.accountName}: debit {line.debitAmount}, credit {line.creditAmount}
                </li>)}</ul>
              </details></td>
              <td>{journal.debitTotal}</td><td>{journal.creditTotal}</td><td>{journal.status.replace("_", " ")}</td>
              <td className="accounting-actions">
                {journal.status === "draft" && journal.createdByUserId === userId &&
                  <button type="button" className="accounting-text-button" onClick={() => { void updateJournal("submit", journal.id); }}>Submit</button>}
                {journal.status === "draft" && (journal.createdByUserId === userId || ["owner", "admin"].includes(role)) && <>
                  <button type="button" className="accounting-text-button" onClick={() => editJournal(journal)}>Edit</button>
                  <button type="button" className="accounting-text-button" onClick={() => { void deleteJournal(journal); }}>Delete</button>
                </>}
                {journal.status === "pending_review" && canReview && journal.createdByUserId !== userId &&
                  <button type="button" className="accounting-text-button" onClick={() => { void updateJournal("approve", journal.id); }}>Approve</button>}
                {journal.status === "approved" && canReview && journal.createdByUserId !== userId &&
                  <button type="button" className="accounting-text-button" onClick={() => { void updateJournal("post", journal.id); }}>Post</button>}
              </td>
            </tr>)}</tbody></table></div>}
      </section>

      <section className="panel accounting-panel">
        <div className="panel-heading"><div><h3>Trial balance</h3><p>Derived from posted journal lines for the selected company and period{trialBalance ? ` · ${trialBalance.currencyCode}` : ""}.</p></div></div>
        <form className="accounting-form" onSubmit={loadTrialBalance}>
          <label>From<input type="date" required value={from} onChange={event => setFrom(event.target.value)} /></label>
          <label>To<input type="date" required value={to} onChange={event => setTo(event.target.value)} /></label>
          <button className="accounting-button" type="submit" disabled={!legalEntityId}>Run trial balance</button>
        </form>
        {trialBalance && (
          <div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Debit</th><th>Credit</th></tr></thead>
            <tbody>{trialBalance.accounts.map(account => <tr key={account.accountId}>
              <td>{account.code}</td><td>{account.name}</td><td>{account.accountType}</td>
              <td>{account.debitTotal}</td><td>{account.creditTotal}</td>
            </tr>)}
              <tr><th colSpan={3}>Totals</th><th>{trialBalance.debitTotal}</th><th>{trialBalance.creditTotal}</th></tr>
            </tbody></table></div>
        )}
      </section>
    </div>
  );
}
