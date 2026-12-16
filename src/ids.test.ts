import { nextAvailableId } from "./ids";

describe("nextAvailableId", () => {
  it("uses the first unused sequence even when records were deleted", () => {
    expect(nextAvailableId("EMP-", ["EMP-001", "EMP-003"])).toBe("EMP-002");
  });

  it("respects the configured starting sequence", () => {
    expect(nextAvailableId("EXP-", ["EXP-201", "EXP-203"], 201)).toBe("EXP-202");
  });
});
