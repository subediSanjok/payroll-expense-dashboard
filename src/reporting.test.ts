import { formatCurrency, sumMoney } from "./reporting";

it("sums decimal values without binary floating-point drift", () => {
  expect(sumMoney(["0.1", "0.2"])).toBe("0.3");
});

it("formats large amounts exactly and follows each currency's minor-unit digits", () => {
  expect(formatCurrency("900719925474.09", "USD")).toBe("$900,719,925,474.09");
  expect(formatCurrency("100", "JPY")).toBe("¥100");
  expect(formatCurrency("1.234", "KWD")).toContain("1.234");
});
