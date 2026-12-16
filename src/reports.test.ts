import { buildOverviewCsv } from "./reports";

describe("buildOverviewCsv", () => {
  it("exports payroll and expenses as escaped CSV rows", () => {
    const csv = buildOverviewCsv(
      [{
        id: "EMP-001",
        name: 'Jordan, "J"',
        role: "Manager",
        initials: "JJ",
        salary: 1200,
        status: "Paid",
        department: "Finance"
      }],
      [{
        id: "EXP-001",
        title: '=HYPERLINK("bad")',
        category: "Office",
        date: "2026-12-01",
        amount: 20,
        status: "Pending"
      }]
    );

    expect(csv).toContain('"Jordan, ""J"""');
    expect(csv).toContain(`"'=HYPERLINK(""bad"")"`);
    expect(csv.split("\r\n")).toHaveLength(3);
  });
});
