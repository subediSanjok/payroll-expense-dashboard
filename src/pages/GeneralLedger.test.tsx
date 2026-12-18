import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import GeneralLedger from "./GeneralLedger";

jest.mock("../api", () => ({
  api: {
    getGeneralLedgerAccountGroups: jest.fn(),
    getGeneralLedgerAccounts: jest.fn(),
    getAccountingPeriods: jest.fn(),
    getGeneralLedgerJournals: jest.fn(),
    createAccountingPeriod: jest.fn(),
    updateAccountingPeriod: jest.fn(),
    deleteAccountingPeriod: jest.fn(),
    lockAccountingPeriod: jest.fn(),
    createGeneralLedgerAccountGroup: jest.fn(),
    updateGeneralLedgerAccountGroup: jest.fn(),
    deleteGeneralLedgerAccountGroup: jest.fn(),
    createGeneralLedgerAccount: jest.fn(),
    updateGeneralLedgerAccount: jest.fn(),
    deleteGeneralLedgerAccount: jest.fn(),
    createGeneralLedgerJournal: jest.fn(),
    updateGeneralLedgerJournal: jest.fn(),
    deleteGeneralLedgerJournal: jest.fn(),
    getGeneralLedgerTrialBalance: jest.fn()
  }
}));

const entity = {
  id: "ENTITY-1", name: "Nepal Company", countryCode: "NP",
  currencyCode: "NPR", timezone: "Asia/Kathmandu"
};
const accounts = [
  {
    id: "ACC-CASH", legalEntityId: entity.id, accountGroupId: "GROUP-ASSET",
    groupName: "Assets", code: "1000", name: "Cash", accountType: "asset", status: "active"
  },
  {
    id: "ACC-CAPITAL", legalEntityId: entity.id, accountGroupId: "GROUP-EQUITY",
    groupName: "Equity", code: "3000", name: "Capital", accountType: "equity", status: "active"
  }
] as const;

beforeEach(() => {
  jest.clearAllMocks();
  (api.getGeneralLedgerAccountGroups as jest.Mock).mockResolvedValue([]);
  (api.getGeneralLedgerAccounts as jest.Mock).mockResolvedValue(accounts);
  (api.getAccountingPeriods as jest.Mock).mockResolvedValue([{
    id: "PERIOD-1", legalEntityId: entity.id, legalEntityName: entity.name,
    name: "FY Test", startDate: "2026-01-01", endDate: "2026-12-31",
    status: "open", lockedAt: null
  }]);
  (api.getGeneralLedgerJournals as jest.Mock).mockResolvedValue([]);
  (api.createGeneralLedgerJournal as jest.Mock).mockResolvedValue({
    id: "JOURNAL-1", legalEntityId: entity.id, accountingPeriodId: "PERIOD-1",
    journalNumber: null, sourceType: "manual", sourceRecordId: null,
    accountingDate: "2026-12-17", currencyCode: "NPR", narration: "Opening entry",
    status: "draft", createdByUserId: "USER-1", approvedByUserId: null,
    postedByUserId: null, postedAt: null, debitTotal: "100.0000", creditTotal: "100.0000",
    lines: []
  });
});

it("creates a balanced company-currency journal draft with an idempotency key", async () => {
  render(<GeneralLedger entities={[entity]} userId="USER-1" role="finance" />);

  await screen.findByText("1000");
  fireEvent.change(screen.getByLabelText("Narration"), { target: { value: "Opening entry" } });
  const accountSelects = screen.getAllByLabelText("Account");
  fireEvent.change(accountSelects[0], { target: { value: "ACC-CASH" } });
  fireEvent.change(accountSelects[1], { target: { value: "ACC-CAPITAL" } });
  fireEvent.change(screen.getAllByLabelText("Debit")[0], { target: { value: "100.00" } });
  fireEvent.change(screen.getAllByLabelText("Credit")[1], { target: { value: "100.00" } });
  fireEvent.click(screen.getByRole("button", { name: "Create draft journal" }));

  await waitFor(() => expect(api.createGeneralLedgerJournal).toHaveBeenCalledWith(
    expect.objectContaining({
      legalEntityId: entity.id,
      accountingPeriodId: "PERIOD-1",
      narration: "Opening entry",
      lines: [
        expect.objectContaining({ accountId: "ACC-CASH", description: "Opening entry", debitAmount: "100.00", creditAmount: "0" }),
        expect.objectContaining({ accountId: "ACC-CAPITAL", description: "Opening entry", debitAmount: "0", creditAmount: "100.00" })
      ]
    }),
    expect.any(String)
  ));
  expect(await screen.findByText("Journal draft created. Submit it for independent review.")).toBeInTheDocument();
});

it("edits and deletes only a preparer's draft journal", async () => {
  const draft = {
    id: "JOURNAL-1", legalEntityId: entity.id, accountingPeriodId: "PERIOD-1",
    journalNumber: null, sourceType: "manual" as const, sourceRecordId: null,
    accountingDate: "2026-12-17", currencyCode: "NPR", narration: "Opening entry",
    status: "draft" as const, createdByUserId: "USER-1", approvedByUserId: null,
    postedByUserId: null, postedAt: null, debitTotal: "100.0000", creditTotal: "100.0000",
    lines: [
      { accountId: "ACC-CASH", accountCode: "1000", accountName: "Cash", description: "Cash", debitAmount: "100", creditAmount: "0" },
      { accountId: "ACC-CAPITAL", accountCode: "3000", accountName: "Capital", description: "Capital", debitAmount: "0", creditAmount: "100" }
    ]
  };
  (api.getGeneralLedgerJournals as jest.Mock).mockResolvedValue([draft]);
  (api.updateGeneralLedgerJournal as jest.Mock).mockResolvedValue({ ...draft, narration: "Edited entry" });
  (api.deleteGeneralLedgerJournal as jest.Mock).mockResolvedValue({ deleted: true });
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
  render(<GeneralLedger entities={[entity]} userId="USER-1" role="finance" />);

  const row = (await screen.findByText("Opening entry")).closest("tr");
  expect(row).not.toBeNull();
  fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Narration"), { target: { value: "Edited entry" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(api.updateGeneralLedgerJournal).toHaveBeenCalledWith(
    "JOURNAL-1",
    expect.objectContaining({ narration: "Edited entry", lines: expect.any(Array) })
  ));
  expect(await screen.findByText("Journal draft updated.")).toBeInTheDocument();

  const editedRow = screen.getByText("Edited entry").closest("tr");
  expect(editedRow).not.toBeNull();
  fireEvent.click(within(editedRow as HTMLElement).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(api.deleteGeneralLedgerJournal).toHaveBeenCalledWith("JOURNAL-1"));
  expect(await screen.findByText("Draft journal deleted.")).toBeInTheDocument();
  confirm.mockRestore();
});

it("explains which setup is needed when ledger creation actions are disabled", async () => {
  render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <GeneralLedger entities={[]} userId="USER-1" role="finance" />
    </MemoryRouter>
  );

  expect(screen.getByText(/No legal entities are configured/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Add a legal entity in Settings" })).toHaveAttribute("href", "/settings");
  expect(screen.getByRole("button", { name: "Create open period" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create group" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create account" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create draft journal" })).toBeDisabled();
});

it("creates an accounting period, group, then account when the required company setup exists", async () => {
  const period = {
    id: "PERIOD-1", legalEntityId: entity.id, legalEntityName: entity.name,
    name: "FY 2027", startDate: "2027-01-01", endDate: "2027-12-31", status: "open", lockedAt: null
  };
  const group = {
    id: "GROUP-1", legalEntityId: entity.id, parentGroupId: null,
    code: "ASSET", name: "Assets", accountType: "asset", status: "active"
  };
  (api.createAccountingPeriod as jest.Mock).mockResolvedValue(period);
  (api.createGeneralLedgerAccountGroup as jest.Mock).mockResolvedValue(group);
  (api.createGeneralLedgerAccount as jest.Mock).mockResolvedValue({
    id: "ACC-1", legalEntityId: entity.id, accountGroupId: group.id, groupName: group.name,
    code: "1000", name: "Cash", accountType: "asset", status: "active"
  });
  render(<GeneralLedger entities={[entity]} userId="USER-1" role="finance" />);

  await screen.findByLabelText("Company");
  const periodForm = screen.getByRole("button", { name: "Create open period" }).closest("form");
  expect(periodForm).not.toBeNull();
  fireEvent.change(within(periodForm as HTMLElement).getByLabelText("Name"), { target: { value: "FY 2027" } });
  fireEvent.change(within(periodForm as HTMLElement).getByLabelText("Start date"), { target: { value: "2027-01-01" } });
  fireEvent.change(within(periodForm as HTMLElement).getByLabelText("End date"), { target: { value: "2027-12-31" } });
  fireEvent.click(within(periodForm as HTMLElement).getByRole("button", { name: "Create open period" }));
  expect(await screen.findByText("Accounting period created.")).toBeInTheDocument();

  const groupForm = screen.getByRole("heading", { name: "Create account group" }).closest("form");
  expect(groupForm).not.toBeNull();
  fireEvent.change(within(groupForm as HTMLElement).getByLabelText("Code"), { target: { value: "ASSET" } });
  fireEvent.change(within(groupForm as HTMLElement).getByLabelText("Name"), { target: { value: "Assets" } });
  fireEvent.click(within(groupForm as HTMLElement).getByRole("button", { name: "Create group" }));
  expect(await screen.findByText("Account group created.")).toBeInTheDocument();

  const accountForm = screen.getByRole("heading", { name: "Create ledger account" }).closest("form");
  expect(accountForm).not.toBeNull();
  fireEvent.change(within(accountForm as HTMLElement).getByLabelText("Account group"), { target: { value: group.id } });
  fireEvent.change(within(accountForm as HTMLElement).getByLabelText("Code"), { target: { value: "1000" } });
  fireEvent.change(within(accountForm as HTMLElement).getByLabelText("Name"), { target: { value: "Cash" } });
  fireEvent.click(within(accountForm as HTMLElement).getByRole("button", { name: "Create account" }));
  expect(await screen.findByText("Account created.")).toBeInTheDocument();

  expect(api.createAccountingPeriod).toHaveBeenCalledWith({
    legalEntityId: entity.id, name: "FY 2027", startDate: "2027-01-01", endDate: "2027-12-31"
  });
  expect(api.createGeneralLedgerAccountGroup).toHaveBeenCalledWith({
    legalEntityId: entity.id, code: "ASSET", name: "Assets", accountType: "asset",
    parentGroupId: ""
  });
  expect(api.createGeneralLedgerAccount).toHaveBeenCalledWith({
    legalEntityId: entity.id, accountGroupId: group.id, code: "1000", name: "Cash", accountType: "asset"
  });
});
