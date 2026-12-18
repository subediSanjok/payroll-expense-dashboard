export const nepalRequiredRuleKeys = [
  "annual_income_tax",
  "monthly_tds",
  "ssf_contributions",
  "retirement_gratuity",
  "medical_accident_insurance",
  "overtime",
  "bonus",
  "final_settlement"
] as const;

export type StatutoryRuleKey = typeof nepalRequiredRuleKeys[number];
export type StatutoryRuleStatus = "draft" | "reviewed" | "approved" | "superseded" | "retired";

export const statutoryRuleLabels: Record<StatutoryRuleKey, string> = {
  annual_income_tax: "Annual employment income tax",
  monthly_tds: "Monthly TDS withholding",
  ssf_contributions: "SSF contributions",
  retirement_gratuity: "Provident fund and gratuity treatment",
  medical_accident_insurance: "Medical and accident insurance",
  overtime: "Overtime",
  bonus: "Bonus",
  final_settlement: "Final settlement"
};

export function isStatutoryRuleKey(value: unknown): value is StatutoryRuleKey {
  return typeof value === "string" && (nepalRequiredRuleKeys as readonly string[]).includes(value);
}

export function nepalReadiness(
  rules: Array<{ ruleKey: StatutoryRuleKey; status: StatutoryRuleStatus }>
) {
  const approved = new Set(rules.filter(rule => rule.status === "approved").map(rule => rule.ruleKey));
  const missing = nepalRequiredRuleKeys
    .filter(ruleKey => !approved.has(ruleKey))
    .map(ruleKey => ({ ruleKey, label: statutoryRuleLabels[ruleKey] }));
  return { ready: missing.length === 0, missing };
}

export function approvedNepalRulesAt(
  rules: Array<{ ruleKey: StatutoryRuleKey; status: StatutoryRuleStatus }>
) {
  return nepalReadiness(rules).ready;
}
