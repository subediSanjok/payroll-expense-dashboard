import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import Payroll from "./Payroll";
import type { PayrollPeriod } from "../types";

jest.mock("../api", () => ({
  api: {
    getLegalEntities: jest.fn(),
    getPayrollPeriods: jest.fn(),
    getPayrollHistory: jest.fn(),
    getPayrollPeriod: jest.fn(),
    createPayrollPeriod: jest.fn(),
    calculatePayrollPeriod: jest.fn(),
    submitPayrollPeriod: jest.fn(),
    approvePayrollPeriod: jest.fn(),
    rejectPayrollPeriod: jest.fn()
  }
}));

const entity = { id: "ENT-US", name: "Northstar US", countryCode: "US", currencyCode: "USD", timezone: "America/New_York" };
const item = {
  id: "ITEM-1",
  employeeId: "EMP-1",
  employeeName: "Avery Adams",
  countryCode: "US",
  currencyCode: "USD",
  grossEarnings: 5000,
  totalDeductions: 500,
  employerContributions: 0,
  netAmount: 4500,
  components: []
};
const submittedApproval = {
  id: "APR-1", action: "submitted" as const, actorName: "Payroll preparer",
  comment: null, createdAt: "2026-01-31T12:00:00Z", identityVerified: false as const
};
const approvedApproval = {
  id: "APR-2", action: "approved" as const, actorName: "Payroll reviewer",
  comment: "Checked totals", createdAt: "2026-01-31T13:00:00Z", identityVerified: false as const
};

function period(status: PayrollPeriod["status"], items: PayrollPeriod["items"] = []): PayrollPeriod {
  return {
    id: "PER-1",
    legalEntityId: entity.id,
    legalEntityName: entity.name,
    countryCode: entity.countryCode,
    currencyCode: entity.currencyCode,
    name: "January 2026",
    frequency: "monthly",
    startDate: "2026-01-01",
    endDate: "2026-01-31",
    payDate: "2026-02-05",
    status,
    createdBy: null,
    submittedAt: null,
    decisionAt: null,
    rejectionReason: null,
    createdAt: "2026-01-01T00:00:00Z",
    items,
    approvals: status === "draft" ? [] : [submittedApproval, ...(status === "approved" ? [approvedApproval] : [])]
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.getLegalEntities as jest.Mock).mockResolvedValue([entity]);
  (api.getPayrollPeriods as jest.Mock).mockResolvedValue([]);
  (api.getPayrollHistory as jest.Mock).mockResolvedValue([]);
});

it("creates, calculates, submits, and approves a payroll snapshot without initiating payment", async () => {
  let detail = period("draft");
  let created = false;
  (api.createPayrollPeriod as jest.Mock).mockImplementation(async () => {
    created = true;
    return detail;
  });
  (api.getPayrollPeriod as jest.Mock).mockImplementation(async () => detail);
  (api.calculatePayrollPeriod as jest.Mock).mockImplementation(async () => {
    detail = period("draft", [item]);
    return detail;
  });
  (api.submitPayrollPeriod as jest.Mock).mockImplementation(async () => {
    detail = { ...period("pending_approval", [item]), approvals: [submittedApproval] };
    return detail;
  });
  (api.approvePayrollPeriod as jest.Mock).mockImplementation(async () => {
    detail = period("approved", [item]);
    return detail;
  });
  (api.getPayrollPeriods as jest.Mock).mockImplementation(async () => created ? [detail] : []);
  (api.getPayrollHistory as jest.Mock).mockImplementation(async () => detail.status === "approved" ? [detail] : []);
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Payroll /></MemoryRouter>);

  await screen.findByRole("option", { name: "Northstar US · USD" });
  fireEvent.change(screen.getByLabelText("Legal entity"), { target: { value: entity.id } });
  fireEvent.change(screen.getByLabelText("Period start"), { target: { value: "2026-01-01" } });
  fireEvent.change(screen.getByLabelText("Period end"), { target: { value: "2026-01-31" } });
  fireEvent.change(screen.getByLabelText("Pay date"), { target: { value: "2026-02-05" } });
  fireEvent.click(screen.getByRole("button", { name: "Create draft" }));

  await screen.findByRole("button", { name: /January 2026/ });
  fireEvent.click(await screen.findByRole("button", { name: "Calculate payroll" }));
  expect(await screen.findByText("Avery Adams")).toBeInTheDocument();
  expect(api.calculatePayrollPeriod).toHaveBeenCalledWith("PER-1");

  fireEvent.change(screen.getByLabelText("Submitted by"), { target: { value: "Payroll preparer" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit for approval" }));
  expect(await screen.findByText("Payroll period submitted for approval.")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Reviewer name"), { target: { value: "Payroll reviewer" } });
  fireEvent.change(screen.getByLabelText("Decision comment / rejection reason"), { target: { value: "Checked totals" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(await screen.findByText("Payroll approval recorded.")).toBeInTheDocument();
  expect(api.approvePayrollPeriod).toHaveBeenCalledWith("PER-1", "Payroll reviewer", "Checked totals");
  expect(screen.getAllByText(/identity not verified/)).toHaveLength(2);
  expect(screen.getByText(/No bank payments are initiated/)).toBeInTheDocument();
});
