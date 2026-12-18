import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Accounting from "./Accounting";

jest.mock("../api", () => ({
  api: {
    getAccountingOverview: jest.fn(),
    getAccountingCompanies: jest.fn(),
    createAccountingCompany: jest.fn(),
    getAccountingCostCentres: jest.fn(),
    createAccountingCostCentre: jest.fn(),
    getLegalEntities: jest.fn(),
    getDepartments: jest.fn(),
    getAccountingLedgers: jest.fn(),
    getLedgerMappings: jest.fn()
  }
}));

jest.mock("../app/AuthContext", () => ({
  useAuth: () => ({ session: { role: "finance", selectedWorkspaceId: "WS-DEFAULT" } })
}));

beforeEach(() => {
  jest.clearAllMocks();
  (api.getAccountingOverview as jest.Mock).mockResolvedValue({
    companyCount: 0, ledgerCount: 0, activeMappingCount: 0, costCentreCount: 0, openPeriodCount: 0
  });
  (api.getAccountingCompanies as jest.Mock).mockResolvedValue([]);
  (api.getAccountingCostCentres as jest.Mock).mockResolvedValue([]);
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
  (api.getDepartments as jest.Mock).mockResolvedValue([]);
  (api.getAccountingLedgers as jest.Mock).mockResolvedValue([]);
  (api.getLedgerMappings as jest.Mock).mockResolvedValue([]);
});

it("keeps automated payroll and expense posting disabled in the accounting foundation", async () => {
  render(<MemoryRouter initialEntries={["/accounting/overview"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Accounting /></MemoryRouter>);

  expect(await screen.findByText("Manual general-ledger journals are enabled")).toBeInTheDocument();
  expect(screen.getByText(/Payroll and expense voucher generation, Tally ledger verification, and synchronization remain disabled/)).toBeInTheDocument();
  expect(screen.getAllByText("0")).toHaveLength(4);
});

it("does not display a local Tally endpoint or credentials before connector setup", async () => {
  render(<MemoryRouter initialEntries={["/accounting/tally"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Accounting /></MemoryRouter>);

  expect(await screen.findByText("Connector not configured")).toBeInTheDocument();
  expect(screen.getByText(/No local endpoint, Tally credential, or live connection is stored/)).toBeInTheDocument();
});

it("registers an accounting company without claiming its Tally identity is verified", async () => {
  const entity = { id: "ENTITY-1", name: "Nepal Entity", countryCode: "NP", currencyCode: "NPR", timezone: "Asia/Kathmandu" };
  (api.getLegalEntities as jest.Mock).mockResolvedValue([entity]);
  (api.createAccountingCompany as jest.Mock).mockResolvedValue({
    id: "ACCT-1", legalEntityId: entity.id, legalEntityName: entity.name,
    tallyCompanyName: "Nepal Books", externalCompanyId: null, currencyCode: "NPR",
    identityStatus: "unverified", connectionStatus: "unconfigured", createdAt: ""
  });
  render(<MemoryRouter initialEntries={["/accounting/overview"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Accounting /></MemoryRouter>);

  fireEvent.change(await screen.findByLabelText("Tally company name"), { target: { value: "Nepal Books" } });
  fireEvent.click(screen.getByRole("button", { name: "Register company" }));

  expect(await screen.findByText(/Tally identity remains unverified/)).toBeInTheDocument();
  expect(api.createAccountingCompany).toHaveBeenCalledWith({
    legalEntityId: entity.id, tallyCompanyName: "Nepal Books", externalCompanyId: null
  });
});

it("creates a cost centre for a selected legal entity", async () => {
  const entity = { id: "ENTITY-1", name: "Nepal Entity", countryCode: "NP", currencyCode: "NPR", timezone: "Asia/Kathmandu" };
  (api.getLegalEntities as jest.Mock).mockResolvedValue([entity]);
  (api.createAccountingCostCentre as jest.Mock).mockResolvedValue({ id: "CC-1" });
  render(<MemoryRouter initialEntries={["/accounting/cost-centres"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Accounting /></MemoryRouter>);

  fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "OPS" } });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Operations" } });
  fireEvent.click(screen.getByRole("button", { name: "Create cost centre" }));

  expect(await screen.findByText("Cost centre created.")).toBeInTheDocument();
  expect(api.createAccountingCostCentre).toHaveBeenCalledWith({
    legalEntityId: entity.id, departmentId: null, code: "OPS", name: "Operations"
  });
});
