import { fireEvent, render, screen } from "@testing-library/react";
import { api } from "../api";
import Settings from "./Settings";

jest.mock("../api", () => ({
  api: {
    getLegalEntities: jest.fn(),
    getDepartments: jest.fn(),
    getExchangeRates: jest.fn(),
    getReportingCurrency: jest.fn(),
    updateReportingCurrency: jest.fn(),
    createExchangeRate: jest.fn(),
    createDepartment: jest.fn()
  }
}));

beforeEach(() => {
  jest.clearAllMocks();
  (api.getLegalEntities as jest.Mock).mockResolvedValue([]);
  (api.getDepartments as jest.Mock).mockResolvedValue([]);
  (api.getExchangeRates as jest.Mock).mockResolvedValue([]);
  (api.getReportingCurrency as jest.Mock).mockResolvedValue({ currencyCode: "USD" });
  (api.updateReportingCurrency as jest.Mock).mockImplementation(async currencyCode => ({ currencyCode }));
  (api.createExchangeRate as jest.Mock).mockImplementation(async rate => ({ id: "FX-1", ...rate, createdAt: "" }));
});

it("saves reporting currency and records a dated user-attested rate with its source", async () => {
  render(<Settings />);
  const currencyInput = await screen.findByRole("textbox", { name: "Reporting currency code" });
  fireEvent.change(currencyInput, { target: { value: "EUR" } });
  fireEvent.click(screen.getByRole("button", { name: "Save currency" }));
  expect(await screen.findByText("Reporting currency set to EUR.")).toBeInTheDocument();
  expect(api.updateReportingCurrency).toHaveBeenCalledWith("EUR");

  fireEvent.change(screen.getByLabelText("From currency"), { target: { value: "USD" } });
  fireEvent.change(screen.getByLabelText("To currency"), { target: { value: "EUR" } });
  fireEvent.change(screen.getByLabelText("Rate"), { target: { value: "0.91" } });
  fireEvent.change(screen.getByLabelText("Rate classification"), { target: { value: "verified" } });
  fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Treasury feed" } });
  fireEvent.change(screen.getByLabelText(/Source URL/), { target: { value: "https://rates.example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Add rate" }));

  expect(await screen.findByText("User-attested exchange rate saved.")).toBeInTheDocument();
  expect(api.createExchangeRate).toHaveBeenCalledWith(expect.objectContaining({
    fromCurrency: "USD",
    toCurrency: "EUR",
    rate: "0.91",
    rateType: "verified",
    sourceName: "Treasury feed",
    sourceUrl: "https://rates.example.test"
  }));
  expect(screen.getByText(/does not independently verify the rate or source/)).toBeInTheDocument();
});
