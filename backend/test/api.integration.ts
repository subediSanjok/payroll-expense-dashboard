import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { AddressInfo } from "node:net";
import type { RequestHandler } from "express";
import {
  calculatePayroll,
  calculatePayrollAdjustment,
  calculateFinalSettlement,
  PayrollConfigurationError,
  type CompensationInput
} from "../src/payroll-domain.ts";
import { readJournalDraft, validateJournalDraft } from "../src/accounting-engine-domain.ts";
import { summarizeBudget } from "../src/budget-domain.ts";
import { runMigrations } from "../src/migrations.ts";

process.env.PGPASSWORD = process.env.PGPASSWORD || "test";
const { createApp, default: defaultApp } = await import("../src/index.ts");

test("calculates payroll adjustments and final settlements with decimal arithmetic", () => {
  const adjustment = calculatePayrollAdjustment([
    { adjustmentType: "earning", amount: "1250.125" },
    { adjustmentType: "deduction", amount: "250.125" }
  ], "NPR");
  assert.deepEqual(adjustment, { earnings: "1250.13", deductions: "250.13", net: "1000.00" });

  const settlement = calculateFinalSettlement({
    unusedLeaveAmount: "1000",
    noticePayAmount: "500",
    gratuityAmount: "2000",
    providentFundAmount: "750",
    deductionsAmount: "250"
  }, "NPR");
  assert.deepEqual(settlement, { gross: "4250.00", deductions: "250.00", net: "4000.00" });
});

test("validates journal drafts with decimal-safe amounts and rejects unbalanced or imprecise input", () => {
  const draft = readJournalDraft({
    legalEntityId: "ENT-1",
    accountingPeriodId: "PER-1",
    accountingDate: "2026-04-15",
    narration: "Opening entry",
    lines: [
      { accountId: "ACC-1", description: "Cash", debitAmount: "1000.125", creditAmount: "0" },
      { accountId: "ACC-2", description: "Capital", debitAmount: "0", creditAmount: "1000.1250" }
    ]
  });
  assert.ok(draft);
  assert.deepEqual(validateJournalDraft(draft), {
    lineCount: 2, debitTotal: "1000.1250", creditTotal: "1000.1250", balanced: true
  });

  assert.equal(readJournalDraft({
    legalEntityId: "ENT-1", accountingPeriodId: "PER-1", accountingDate: "2026-04-15",
    narration: "Unbalanced", lines: [
      { accountId: "ACC-1", description: "Debit", debitAmount: "100", creditAmount: "0" },
      { accountId: "ACC-2", description: "Credit", debitAmount: "0", creditAmount: "99" }
    ]
  }), null);
  assert.equal(readJournalDraft({
    legalEntityId: "ENT-1", accountingPeriodId: "PER-1", accountingDate: "2026-04-15",
    narration: "Floating point input", lines: [
      { accountId: "ACC-1", description: "Debit", debitAmount: 100, creditAmount: "0" },
      { accountId: "ACC-2", description: "Credit", debitAmount: "0", creditAmount: "100" }
    ]
  }), null);
  assert.equal(readJournalDraft({
    legalEntityId: "ENT-1", accountingPeriodId: "PER-1", accountingDate: "2026-04-15",
    narration: "Too precise", lines: [
      { accountId: "ACC-1", description: "Debit", debitAmount: "1.00001", creditAmount: "0" },
      { accountId: "ACC-2", description: "Credit", debitAmount: "0", creditAmount: "1.00001" }
    ]
  }), null);
});

type Row = Record<string, unknown>;

class MemoryDatabase {
  employees: Row[] = [];
  expenses: Row[] = [];
  legalEntities: Row[] = [];
  departments: Row[] = [];
  compensation: Row[] = [];
  periods: Row[] = [];
  items: Row[] = [];
  itemComponents: Row[] = [];
  approvals: Row[] = [];
  expenseApprovals: Row[] = [];

  async connect() {
    return { query: this.query.bind(this), release: () => undefined };
  }

  async query(statement: string, values: unknown[] = []) {
    const sql = statement.replace(/\s+/g, " ").trim().toUpperCase();
    const result = (rows: Row[] = []) => ({ rows: rows.map(row => ({ ...row })), rowCount: rows.length });

    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return result();
    if (sql.startsWith("SELECT SET_CONFIG(")) return result([{}]);
    if (sql.startsWith("UPDATE ACCOUNTING_JOURNALS SET STATUS = 'APPROVED'") ||
      sql.startsWith("UPDATE ACCOUNTING_JOURNALS SET STATUS = 'POSTED'")) return result();
    if (sql.startsWith("SELECT CURRENCY_CODE, NAME, COUNTRY_CODE FROM LEGAL_ENTITIES")) {
      const entity = this.legalEntities.find(item => item.id === values[0]);
      return result(entity ? [{
        currency_code: entity.currency_code, name: entity.name, country_code: entity.country_code
      }] : []);
    }
    if (sql.startsWith("SELECT * FROM LEGAL_ENTITIES")) {
      return result(this.legalEntities.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))));
    }
    if (sql.startsWith("SELECT COUNTRY_CODE, CURRENCY_CODE FROM LEGAL_ENTITIES")) {
      const entity = this.legalEntities.find(item => item.id === values[0]);
      return result(entity ? [{ country_code: entity.country_code, currency_code: entity.currency_code }] : []);
    }
    if (sql.startsWith("SELECT (SELECT COUNT(*) FROM EMPLOYEES")) {
      return result([{
        employee_count: this.employees.filter(item => item.legal_entity_id === values[0]).length,
        period_count: this.periods.filter(item => item.legal_entity_id === values[0]).length
      }]);
    }
    if (sql.startsWith("INSERT INTO LEGAL_ENTITIES")) {
      const [id, name, country_code, currency_code, timezone] = values;
      const entity = { id, name, country_code, currency_code, timezone };
      this.legalEntities.push(entity);
      return result([entity]);
    }
    if (sql.startsWith("UPDATE LEGAL_ENTITIES")) {
      const entity = this.legalEntities.find(item => item.id === values[4]);
      if (!entity) return result();
      Object.assign(entity, { name: values[0], country_code: values[1], currency_code: values[2], timezone: values[3] });
      return result([entity]);
    }
    if (sql.startsWith("DELETE FROM LEGAL_ENTITIES")) {
      const index = this.legalEntities.findIndex(item => item.id === values[0]);
      if (index < 0) return result();
      return result(this.legalEntities.splice(index, 1));
    }
    if (sql.startsWith("SELECT D.*, LE.NAME AS LEGAL_ENTITY_NAME")) {
      return result(this.departments.map(department => ({
        ...department,
        legal_entity_name: this.legalEntities.find(entity => entity.id === department.legal_entity_id)?.name ?? null
      })));
    }
    if (sql.startsWith("INSERT INTO DEPARTMENTS")) {
      const [id, name, legal_entity_id] = values;
      const department = { id, name, legal_entity_id };
      this.departments.push(department);
      return result([department]);
    }
    if (sql.startsWith("UPDATE DEPARTMENTS")) {
      const department = this.departments.find(item => item.id === values[2]);
      if (!department) return result();
      Object.assign(department, { name: values[0], legal_entity_id: values[1] });
      return result([department]);
    }
    if (sql.startsWith("DELETE FROM DEPARTMENTS")) {
      const index = this.departments.findIndex(item => item.id === values[0]);
      if (index < 0) return result();
      return result(this.departments.splice(index, 1));
    }
    if (sql.startsWith("SELECT ID, EFFECTIVE_FROM FROM EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const current = this.compensation
        .filter(item => item.employee_id === values[0] && item.code === "BASE_SALARY" && item.effective_to == null)
        .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))[0];
      return result(current ? [current] : []);
    }
    if (sql.startsWith("UPDATE EMPLOYEE_COMPENSATION_COMPONENTS SET AMOUNT = $1")) {
      const component = this.compensation.find(item => item.id === values[2]);
      if (!component) return result();
      component.amount = values[0];
      component.currency_code = values[1];
      return result([component]);
    }
    if (sql.startsWith("UPDATE EMPLOYEE_COMPENSATION_COMPONENTS SET EFFECTIVE_TO")) {
      const component = this.compensation.find(item => item.id === values[1]);
      if (!component) return result();
      component.effective_to = String(values[0]).slice(0, 10);
      return result([component]);
    }
    if (sql.startsWith("INSERT INTO EMPLOYEE_COMPENSATION_COMPONENTS") && sql.includes("'BASE_SALARY'")) {
      const [id, employee_id, amount, currency_code, effective_from] = values;
      const component = {
        id, employee_id, code: "BASE_SALARY", name: "Base salary", component_type: "earning",
        calculation_method: "fixed", amount, percentage_basis: null, currency_code,
        frequency: "monthly", effective_from: effective_from ?? "2026-12-16", effective_to: null,
        is_statutory: false, jurisdiction_code: null, source_url: null, source_verified_on: null,
        reviewed_by: null, status: "reviewed"
      };
      this.compensation.push(component);
      return result([component]);
    }
    if (sql.startsWith("SELECT ID FROM EMPLOYEES WHERE ID = $1")) {
      const employee = this.employees.find(item => item.id === values[0]);
      return result(employee ? [{ id: employee.id }] : []);
    }
    if (sql.startsWith("SELECT SALARY, SALARY_CURRENCY FROM EMPLOYEES")) {
      const employee = this.employees.find(item => item.id === values[0]);
      return result(employee ? [{ salary: employee.salary, salary_currency: employee.salary_currency }] : []);
    }
    if (sql.startsWith("SELECT ID, LEGAL_ENTITY_ID FROM EMPLOYEES")) {
      const employee = this.employees.find(item => item.id === values[0]);
      return result(employee ? [employee] : []);
    }
    if (sql.startsWith("SELECT CODE FROM EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const component = this.compensation.find(item => item.id === values[0]);
      return result(component ? [{ code: component.code }] : []);
    }
    if (sql.startsWith("SELECT ID FROM EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const component = this.compensation.find(item => item.id === values[0]);
      return result(component ? [{ id: component.id }] : []);
    }
    if (sql.startsWith("SELECT * FROM EMPLOYEE_COMPENSATION_COMPONENTS WHERE EMPLOYEE_ID")) {
      return result(this.compensation.filter(item => item.employee_id === values[0]));
    }
    if (sql.startsWith("INSERT INTO EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const [id, employee_id, code, name, component_type, calculation_method, amount,
        percentage_basis, currency_code, frequency, effective_from, effective_to, is_statutory,
        jurisdiction_code, source_url, source_verified_on, status] = values;
      const component = {
        id, employee_id, code, name, component_type, calculation_method, amount,
        percentage_basis, currency_code, frequency, effective_from, effective_to, is_statutory,
        jurisdiction_code, source_url, source_verified_on, reviewed_by: null, reviewed_at: null, status
      };
      this.compensation.push(component);
      return result([component]);
    }
    if (sql.startsWith("UPDATE EMPLOYEE_COMPENSATION_COMPONENTS SET CODE = $1")) {
      const component = this.compensation.find(item => item.id === values[17]);
      if (!component) return result();
      Object.assign(component, {
        code: values[0], name: values[1], component_type: values[2], calculation_method: values[3],
        amount: values[4], percentage_basis: values[5], currency_code: values[6], frequency: values[7],
        effective_from: values[8], effective_to: values[9], is_statutory: values[10],
        jurisdiction_code: values[11], source_url: values[12], source_verified_on: values[13],
        status: values[14], reviewed_by: null, reviewed_at: null,
        tax_treatment: values[15], payroll_category: values[16]
      });
      return result([component]);
    }
    if (sql.startsWith("UPDATE EMPLOYEE_COMPENSATION_COMPONENTS SET STATUS = 'REVIEWED'")) {
      const component = this.compensation.find(item => item.id === values[1]);
      if (!component || (component.is_statutory && (!component.jurisdiction_code || !component.source_url || !component.source_verified_on))) return result();
      component.status = "reviewed";
      component.reviewed_by = values[0];
      component.reviewed_at = "2026-12-16T00:00:00.000Z";
      return result([component]);
    }
    if (sql.startsWith("DELETE FROM EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const index = this.compensation.findIndex(item => item.id === values[0] && item.code !== "BASE_SALARY");
      if (index < 0) return result();
      return result(this.compensation.splice(index, 1));
    }
    if (sql.includes("COUNT(I.ID)::INT AS EMPLOYEE_COUNT")) {
      return result(this.periods
        .filter(period => ["approved", "rejected"].includes(String(period.status)))
        .map(period => {
          const items = this.items.filter(item => item.payroll_period_id === period.id);
          const entity = this.legalEntities.find(item => item.id === period.legal_entity_id);
          return {
            ...period,
            legal_entity_name: entity?.name,
            country_code: entity?.country_code,
            currency_code: entity?.currency_code,
            employee_count: items.length,
            gross_total: items.reduce((sum, item) => sum + Number(item.gross_earnings), 0),
            deductions_total: items.reduce((sum, item) => sum + Number(item.total_deductions), 0),
            net_total: items.reduce((sum, item) => sum + Number(item.net_amount), 0)
          };
        }));
    }
    if (sql.startsWith("SELECT P.*, LE.NAME AS LEGAL_ENTITY_NAME") && sql.includes("WHERE P.ID = $1")) {
      const period = this.periods.find(item => item.id === values[0]);
      return result(period ? [{
        ...period,
        legal_entity_name: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.name,
        country_code: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.country_code,
        currency_code: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.currency_code
      }] : []);
    }
    if (sql.startsWith("SELECT P.*, LE.NAME AS LEGAL_ENTITY_NAME")) {
      return result(this.periods.map(period => ({
        ...period,
        legal_entity_name: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.name,
        country_code: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.country_code,
        currency_code: this.legalEntities.find(entity => entity.id === period.legal_entity_id)?.currency_code
      })));
    }
    if (sql.startsWith("INSERT INTO PAYROLL_PERIODS")) {
      const [id, legal_entity_id, name, frequency, start_date, end_date, pay_date] = values;
      const period = {
        id, legal_entity_id, name, frequency, start_date, end_date, pay_date,
        status: "draft", created_by: null, submitted_at: null, decision_at: null,
        rejection_reason: null, created_at: "2026-12-16T00:00:00.000Z"
      };
      this.periods.push(period);
      return result([period]);
    }
    if (sql.startsWith("SELECT ID, STATUS, CREATED_BY_USER_ID FROM PAYROLL_PERIODS")) {
      const period = this.periods.find(item => item.id === values[0]);
      return result(period ? [{
        id: period.id, status: period.status, created_by_user_id: period.created_by_user_id ?? null
      }] : []);
    }
    if (sql.startsWith("SELECT ID, STATUS FROM PAYROLL_PERIODS")) {
      const period = this.periods.find(item => item.id === values[0]);
      return result(period ? [{ id: period.id, status: period.status }] : []);
    }
    if (sql.startsWith("SELECT P.ID, P.STATUS FROM PAYROLL_PERIODS")) {
      const period = this.periods.find(item => item.id === values[0]);
      return result(period ? [{ id: period.id, status: period.status }] : []);
    }
    if (sql.startsWith("SELECT * FROM PAYROLL_ITEMS WHERE PAYROLL_PERIOD_ID")) {
      return result(this.items.filter(item => item.payroll_period_id === values[0]));
    }
    if (sql.startsWith("SELECT * FROM PAYROLL_APPROVALS WHERE PAYROLL_PERIOD_ID")) {
      return result(this.approvals.filter(item => item.payroll_period_id === values[0]));
    }
    if (sql.startsWith("SELECT * FROM PAYROLL_ITEM_COMPONENTS WHERE PAYROLL_ITEM_ID")) {
      return result(this.itemComponents.filter(item => item.payroll_item_id === values[0]));
    }
    if (sql.startsWith("SELECT COUNT(*)::INT AS COUNT FROM PAYROLL_ITEMS")) {
      return result([{ count: this.items.filter(item => item.payroll_period_id === values[0]).length }]);
    }
    if (sql.startsWith("DELETE FROM PAYROLL_ITEMS")) {
      this.items = this.items.filter(item => item.payroll_period_id !== values[0]);
      return result();
    }
    if (sql.startsWith("INSERT INTO PAYROLL_ITEMS")) {
      const [id, payroll_period_id, employee_id, employee_name, country_code, currency_code,
        gross_earnings, total_deductions, employer_contributions, net_amount] = values;
      const item = {
        id, payroll_period_id, employee_id, employee_name, country_code, currency_code,
        gross_earnings, total_deductions, employer_contributions, net_amount
      };
      this.items.push(item);
      return result([{ id }]);
    }
    if (sql.startsWith("INSERT INTO PAYROLL_ITEM_COMPONENTS")) {
      const [id, payroll_item_id, source_component_id, code, name, component_type,
        calculation_method, configured_amount, calculated_amount, currency_code, is_statutory,
        jurisdiction_code, source_url, source_verified_on, reviewed_by] = values;
      const component = {
        id, payroll_item_id, source_component_id, code, name, component_type, calculation_method,
        configured_amount, calculated_amount, currency_code, is_statutory, jurisdiction_code,
        source_url, source_verified_on, reviewed_by
      };
      this.itemComponents.push(component);
      return result([component]);
    }
    if (sql.startsWith("UPDATE PAYROLL_PERIODS SET STATUS = 'PENDING_APPROVAL'")) {
      const period = this.periods.find(item => item.id === values[0]);
      if (!period) return result();
      period.status = "pending_approval";
      period.submitted_at = "2026-12-16T00:00:00.000Z";
      return result([period]);
    }
    if (sql.startsWith("UPDATE PAYROLL_PERIODS SET STATUS = $1")) {
      const period = this.periods.find(item => item.id === values[2]);
      if (!period) return result();
      period.status = values[0];
      period.rejection_reason = values[1];
      period.decision_at = "2026-12-16T00:00:00.000Z";
      return result([period]);
    }
    if (sql.startsWith("INSERT INTO PAYROLL_APPROVALS")) {
      const [id, payroll_period_id, action, actor_name, comment] = sql.includes("'SUBMITTED'")
        ? [values[0], values[1], "submitted", values[2], values[3]]
        : values;
      const approval = { id, payroll_period_id, action, actor_name, comment, created_at: "2026-12-16T00:00:00.000Z" };
      this.approvals.push(approval);
      return result([approval]);
    }
    if (sql.startsWith("SELECT ID, STATUS, EMPLOYEE_ID FROM EXPENSES WHERE ID = $1")) {
      const expense = this.expenses.find(item => item.id === values[0]);
      return result(expense ? [{
        id: expense.id, status: expense.status, employee_id: expense.employee_id
      }] : []);
    }
    if (sql.startsWith("SELECT ID, STATUS FROM EXPENSES WHERE ID = $1")) {
      const expense = this.expenses.find(item => item.id === values[0]);
      return result(expense ? [{ id: expense.id, status: expense.status }] : []);
    }
    if (sql.startsWith("SELECT STATUS FROM EXPENSES WHERE ID = $1")) {
      const expense = this.expenses.find(item => item.id === values[0]);
      return result(expense ? [{ status: expense.status }] : []);
    }
    if (sql.startsWith("SELECT ID FROM EXPENSES WHERE ID = $1")) {
      const expense = this.expenses.find(item => item.id === values[0]);
      return result(expense ? [{ id: expense.id }] : []);
    }
    if (sql.startsWith("INSERT INTO EXPENSE_APPROVALS")) {
      const [id, expense_id, action, reviewer_name, comment] = values;
      const approval = { id, expense_id, action, reviewer_name, comment, created_at: "2026-12-16T00:00:00.000Z" };
      this.expenseApprovals.push(approval);
      return result([approval]);
    }
    if (sql.includes("FROM EMPLOYEES E") && sql.includes("LEFT JOIN LEGAL_ENTITIES")) {
      return result(this.employees.map(employee => ({
        ...employee,
        legal_entity_name: this.legalEntities.find(entity => entity.id === employee.legal_entity_id)?.name ?? null,
        entity_currency_code: this.legalEntities.find(entity => entity.id === employee.legal_entity_id)?.currency_code ?? null,
        resolved_country_code: employee.country_code ?? this.legalEntities.find(entity => entity.id === employee.legal_entity_id)?.country_code ?? null,
        department_name: this.departments.find(department => department.id === employee.department_id)?.name ?? employee.department
      })));
    }
    if (sql.includes("FROM EMPLOYEES E") && sql.includes("LEFT JOIN EMPLOYEE_COMPENSATION_COMPONENTS")) {
      const [legalEntityId, startDate, endDate] = values;
      const rows: Row[] = [];
      for (const employee of this.employees.filter(item =>
        item.legal_entity_id === legalEntityId &&
        item.employment_status === "active" &&
        (item.start_date == null || String(item.start_date) <= String(endDate)) &&
        (item.end_date == null || String(item.end_date) >= String(startDate))
      )) {
        const entity = this.legalEntities.find(item => item.id === legalEntityId);
        const components = this.compensation.filter(component =>
          component.employee_id === employee.id &&
          String(component.effective_from) <= String(endDate) &&
          (component.effective_to == null || String(component.effective_to) >= String(startDate))
        );
        const baseRow = {
          employee_id: employee.id,
          employee_name: employee.name,
          salary: employee.salary,
          employee_country_code: employee.country_code ?? entity?.country_code ?? null,
          currency_code: entity?.currency_code
        };
        if (!components.length) rows.push({ ...baseRow, component_id: null });
        for (const component of components) {
          rows.push({
            ...baseRow,
            component_id: component.id,
            code: component.code,
            component_name: component.name,
            component_type: component.component_type,
            calculation_method: component.calculation_method,
            amount: component.amount,
            percentage_basis: component.percentage_basis,
            component_currency: component.currency_code,
            component_frequency: component.frequency,
            effective_from: component.effective_from,
            effective_to: component.effective_to,
            is_statutory: component.is_statutory,
            jurisdiction_code: component.jurisdiction_code,
            source_url: component.source_url,
            source_verified_on: component.source_verified_on,
            reviewed_by: component.reviewed_by,
            component_status: component.status
          });
        }
      }
      return result(rows);
    }

    if (sql === "SELECT 1") return result([{ value: 1 }]);
    if (sql.startsWith("SELECT * FROM EMPLOYEES")) return result(this.employees);
    if (sql.includes("FROM EXPENSES E") && sql.includes("WHERE E.ID = $1")) {
      const expense = this.expenses.find(item => item.id === values[0]);
      return result(expense ? [this.joinExpense(expense)] : []);
    }
    if (sql.includes("FROM EXPENSES E") && sql.includes("ORDER BY E.DATE DESC")) {
      return result([...this.expenses].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(item => this.joinExpense(item)));
    }
    if (sql.startsWith("INSERT INTO EMPLOYEES")) {
      const [id, name, role, initials, salary, status, department, country_code, legal_entity_id,
        department_id, employment_status, salary_currency, start_date, end_date] = values;
      if (this.employees.some(item => item.id === id)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      const employee = {
        id, name, role, initials, salary, status, department, country_code, legal_entity_id,
        department_id, employment_status, salary_currency, start_date, end_date
      };
      this.employees.push(employee);
      return result([employee]);
    }
    if (sql.startsWith("UPDATE EMPLOYEES SET STATUS = 'PAID'")) {
      const updated = this.employees.filter(item => item.status === "Pending");
      updated.forEach(item => { item.status = "Paid"; });
      return result(updated);
    }
    if (sql.startsWith("UPDATE EMPLOYEES SET STATUS = $1 WHERE ID = $2")) {
      const employee = this.employees.find(item => item.id === values[1]);
      if (!employee) return result();
      employee.status = values[0];
      return result([employee]);
    }
    if (sql.startsWith("UPDATE EMPLOYEES SET NAME = $1")) {
      const employee = this.employees.find(item => item.id === values[13]);
      if (!employee) return result();
      Object.assign(employee, {
        name: values[0], role: values[1], initials: values[2],
        salary: values[3], status: values[4], department: values[5], country_code: values[6],
        legal_entity_id: values[7], department_id: values[8], employment_status: values[9],
        salary_currency: values[10], start_date: values[11], end_date: values[12]
      });
      return result([employee]);
    }
    if (sql.startsWith("DELETE FROM EMPLOYEES")) {
      const index = this.employees.findIndex(item => item.id === values[0]);
      if (index < 0) return result();
      return result(this.employees.splice(index, 1));
    }
    if (sql.startsWith("INSERT INTO EXPENSES")) {
      const [id, title, category, date, amount, currency_code, status, employee_id] = values;
      if (this.expenses.some(item => item.id === id)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      if (employee_id && !this.employees.some(item => item.id === employee_id)) {
        throw Object.assign(new Error("employee missing"), { code: "23503" });
      }
      const expense = { id, title, category, date, amount, currency_code, status, employee_id };
      this.expenses.push(expense);
      return result([expense]);
    }
    if (sql.startsWith("UPDATE EXPENSES SET STATUS = $1")) {
      const expense = this.expenses.find(item => item.id === values[1]);
      if (!expense) return result();
      expense.status = values[0];
      return result([expense]);
    }
    if (sql.startsWith("UPDATE EXPENSES SET TITLE = $1")) {
      const expense = this.expenses.find(item => item.id === values[6] && item.status === "Pending");
      if (!expense) return result();
      Object.assign(expense, {
        title: values[0], category: values[1], date: values[2], amount: values[3],
        currency_code: values[4], employee_id: values[5]
      });
      return result([expense]);
    }
    if (sql.startsWith("DELETE FROM EXPENSES")) {
      const index = this.expenses.findIndex(item => item.id === values[0] && item.status === "Pending");
      if (index < 0) return result();
      return result(this.expenses.splice(index, 1));
    }
    if (sql.startsWith("SELECT ADJUSTMENT_TYPE, AMOUNT FROM PAYROLL_ADJUSTMENTS")) {
      return result([]);
    }
    if (sql.startsWith("SELECT UNUSED_LEAVE_AMOUNT, NOTICE_PAY_AMOUNT")) {
      return result([]);
    }
    throw new Error(`Unexpected SQL in API test: ${sql}`);
  }

  private joinExpense(expense: Row): Row {
    const employee = this.employees.find(item => item.id === expense.employee_id);
    const entity = this.legalEntities.find(item => item.id === employee?.legal_entity_id);
    const approval = this.expenseApprovals.find(item => item.expense_id === expense.id);
    return {
      ...expense,
      employee_name: employee?.name ?? null,
      legal_entity_id: employee?.legal_entity_id ?? null,
      legal_entity_name: entity?.name ?? null,
      department_id: employee?.department_id ?? null,
      department_name: employee?.department ?? null,
      review_action: approval?.action ?? null,
      reviewer_name: approval?.reviewer_name ?? null,
      review_comment: approval?.comment ?? null,
      reviewed_at: approval?.created_at ?? null
    };
  }
}

class CurrencyMemoryDatabase extends MemoryDatabase {
  settings = new Map<string, string>([["reporting_currency", "USD"]]);
  rates: Row[] = [];

  async query(statement: string, values: unknown[] = []) {
    const sql = statement.replace(/\s+/g, " ").trim().toUpperCase();
    const result = (rows: Row[] = []) => ({ rows: rows.map(row => ({ ...row })), rowCount: rows.length });
    if (sql.startsWith("SELECT SETTING_VALUE FROM WORKSPACE_SETTINGS")) {
      const value = this.settings.get("reporting_currency");
      return result(value ? [{ setting_value: value }] : []);
    }
    if (sql.startsWith("INSERT INTO WORKSPACE_SETTINGS")) {
      this.settings.set("reporting_currency", String(values[0]));
      return result([{ setting_value: values[0] }]);
    }
    if (sql.startsWith("SELECT * FROM EXCHANGE_RATES")) {
      return result(this.rates.slice().sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from))));
    }
    if (sql.startsWith("INSERT INTO EXCHANGE_RATES")) {
      const [id, from_currency, to_currency, rate, effective_from, rate_type, source_name, source_url, notes] = values;
      if (this.rates.some(row =>
        row.from_currency === from_currency && row.to_currency === to_currency && row.effective_from === effective_from
      )) throw Object.assign(new Error("duplicate rate"), { code: "23505" });
      const row = {
        id, from_currency, to_currency, rate, effective_from, rate_type,
        source_name, source_url, notes, created_at: "2026-12-16T00:00:00.000Z"
      };
      this.rates.push(row);
      return result([row]);
    }
    if (sql.includes("FROM EXCHANGE_RATES") && sql.includes("WHERE FROM_CURRENCY = $1")) {
      const [from, to, date] = values;
      const candidates = this.rates
        .filter(row => row.from_currency === from && row.to_currency === to && String(row.effective_from) <= String(date))
        .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
      return result(candidates.slice(0, 1));
    }
    return super.query(statement, values);
  }
}

class BudgetMemoryDatabase extends MemoryDatabase {
  budgets: Row[] = [];
  reportingCurrency = "USD";

  override async query(statement: string, values: unknown[] = []) {
    const sql = statement.replace(/\s+/g, " ").trim().toUpperCase();
    const result = (rows: Row[] = []) => ({ rows: rows.map(row => ({ ...row })), rowCount: rows.length });
    if (sql.includes("FROM WORKSPACE_SETTINGS") && sql.includes("REPORTING_CURRENCY")) {
      return result([{ setting_value: this.reportingCurrency }]);
    }
    if (sql.startsWith("SELECT ID, LEGAL_ENTITY_ID FROM EXPENSE_BUDGETS")) {
      return result(this.budgets
        .filter(row => row.period_month === values[0] && String(row.category).toLowerCase() === String(values[1]).toLowerCase())
        .map(row => ({ id: row.id, legal_entity_id: row.legal_entity_id })));
    }
    if (sql.startsWith("SELECT ID FROM LEGAL_ENTITIES WHERE ID = $1")) {
      return result(this.legalEntities.some(row => row.id === values[0]) ? [{ id: values[0] }] : []);
    }
    if (sql.includes("FROM EXPENSE_BUDGETS B") && sql.includes("LEFT JOIN LEGAL_ENTITIES")) {
      const month = values[0];
      const entityId = values[1];
      return result(this.budgets
        .filter(row => row.period_month === month && (entityId == null || row.legal_entity_id == null || row.legal_entity_id === entityId))
        .map(row => ({
          ...row,
          legal_entity_name: this.legalEntities.find(entity => entity.id === row.legal_entity_id)?.name ?? null
        })));
    }
    if (sql.startsWith("INSERT INTO EXPENSE_BUDGETS")) {
      const [id, period_month, category, legal_entity_id, amount, currency_code, created_by] = values;
      const budget = {
        id, period_month, category, legal_entity_id, amount, currency_code, created_by,
        created_at: "2026-12-16T00:00:00.000Z",
        legal_entity_name: this.legalEntities.find(entity => entity.id === legal_entity_id)?.name ?? null
      };
      this.budgets.push(budget);
      return result([budget]);
    }
    if (sql.startsWith("UPDATE EXPENSE_BUDGETS")) {
      const [period_month, category, legal_entity_id, amount, currency_code, id] = values;
      const budget = this.budgets.find(row => row.id === id);
      if (!budget) return result();
      Object.assign(budget, { period_month, category, legal_entity_id, amount, currency_code });
      return result([budget]);
    }
    if (sql.startsWith("DELETE FROM EXPENSE_BUDGETS")) {
      const index = this.budgets.findIndex(row => row.id === values[0]);
      return result(index < 0 ? [] : [this.budgets.splice(index, 1)[0]]);
    }
    if (sql.startsWith("SELECT E.ID, E.CATEGORY, E.DATE::TEXT AS DATE")) {
      const [month, legalEntityId] = values;
      const monthDate = new Date(`${String(month)}T00:00:00.000Z`);
      monthDate.setUTCMonth(monthDate.getUTCMonth() + 1);
      const nextMonth = monthDate.toISOString().slice(0, 10);
      return result(this.expenses
        .filter(expense => String(expense.date) >= String(month) && String(expense.date) < nextMonth)
        .map(expense => {
          const employee = this.employees.find(row => row.id === expense.employee_id);
          const entity = this.legalEntities.find(row => row.id === employee?.legal_entity_id);
          return {
            id: expense.id, category: expense.category, date: expense.date, amount: expense.amount,
            currency_code: expense.currency_code, status: expense.status,
            legal_entity_id: employee?.legal_entity_id ?? null, legal_entity_name: entity?.name ?? null
          };
        })
        .filter(expense => legalEntityId == null || expense.legal_entity_id === legalEntityId));
    }
    if (sql.includes("FROM EXCHANGE_RATES") && sql.includes("WHERE FROM_CURRENCY = $1")) return result();
    return super.query(statement, values);
  }
}

async function withApi(
  run: (baseUrl: string) => Promise<void>,
  database = new MemoryDatabase(),
  authenticated = true,
  role = "owner"
) {
  const authenticationMiddleware: RequestHandler = (request, _response, next) => {
    request.auth = {
      userId: "test-owner",
      email: "owner@example.test",
      displayName: "Test Owner",
      workspaceId: "WS-DEFAULT",
      workspaceName: "Test workspace",
      role,
      employeeId: role === "employee" ? "EMP-001" : null,
      allEntities: true,
      entityIds: [],
      csrfToken: "test-csrf",
      workspaces: [{ id: "WS-DEFAULT", name: "Test workspace", role: "owner" }]
    };
    next();
  };
  const server = createApp(
    database as unknown as Parameters<typeof createApp>[0],
    authenticated ? { authenticationMiddleware } : {}
  ).listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

test("requires authentication for business API routes", async () => {
  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/employees");
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Authentication required" });
  }, new MemoryDatabase(), false);
});

test("accounting setup is hidden from employees and writable finance requests are validated", async () => {
  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/overview");
    assert.equal(response.status, 403);
  }, new MemoryDatabase(), true, "employee");

  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/companies", "POST", {
      tallyCompanyName: "Incomplete company"
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      message: "Legal entity and Tally company name are required; external company ID must be text"
    });
  }, new MemoryDatabase(), true, "finance");

  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/companies", "POST", {});
    assert.equal(response.status, 403);
  }, new MemoryDatabase(), true, "auditor");
});

test("journal review and posting are unavailable to the journal preparer role", async () => {
  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/accounting/general-ledger/journals/JRN-1/approve", "POST", {})).status, 403);
    assert.equal((await request(baseUrl, "/api/accounting/general-ledger/journals/JRN-1/post", "POST", {})).status, 403);
  }, new MemoryDatabase(), true, "finance");

  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/accounting/general-ledger/journals/JRN-1/approve", "POST", {})).status, 403);
  }, new MemoryDatabase(), true, "employee");

  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/accounting/general-ledger/journals/JRN-1/approve", "POST", {})).status, 409);
  }, new MemoryDatabase(), true, "approver");
});

test("general-ledger edits remain role-gated and journal updates require a balanced draft", async () => {
  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/general-ledger/account-groups/GROUP-1", "PUT", {});
    assert.equal(response.status, 403);
  }, new MemoryDatabase(), true, "employee");

  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/general-ledger/journals/JRN-1", "PUT", {});
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: "Provide a valid, balanced journal draft" });
  }, new MemoryDatabase(), true, "finance");

  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/accounting/periods/PERIOD-1", "PUT", {});
    assert.equal(response.status, 403);
  }, new MemoryDatabase(), true, "approver");
});

test("general-ledger journal creation requires decimal-string amounts and an idempotency key", async () => {
  await withApi(async baseUrl => {
    const body = {
      legalEntityId: "ENTITY-1",
      accountingPeriodId: "PERIOD-1",
      accountingDate: "2026-04-15",
      narration: "Opening entry",
      lines: [
        { accountId: "ACC-1", description: "Cash", debitAmount: "100", creditAmount: "0" },
        { accountId: "ACC-2", description: "Capital", debitAmount: "0", creditAmount: "100" }
      ]
    };
    const noKey = await fetch(`${baseUrl}/api/accounting/general-ledger/journals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    assert.equal(noKey.status, 400);

    const imprecise = await fetch(`${baseUrl}/api/accounting/general-ledger/journals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "journal-test-1" },
      body: JSON.stringify({
        ...body,
        lines: [
          { accountId: "ACC-1", description: "Cash", debitAmount: 100, creditAmount: "0" },
          { accountId: "ACC-2", description: "Capital", debitAmount: "0", creditAmount: "100" }
        ]
      })
    });
    assert.equal(imprecise.status, 400);
  });
});

test("applies production-safe response headers to every API route", async () => {
  await withApi(async baseUrl => {
    const response = await request(baseUrl, "/api/health");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=(), payment=()");
    assert.equal(response.headers.get("content-security-policy"), "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    assert.equal(response.headers.get("strict-transport-security"), null);
  });
});

test("allows employee reporting conversions but not budget access", async () => {
  await withApi(async baseUrl => {
    const conversion = await request(baseUrl, "/api/reporting-conversions", "POST", {
      items: [{ id: "own-record", amount: "12.34", currencyCode: "USD", effectiveDate: "2026-03-01" }]
    });
    assert.equal(conversion.status, 200);
    const body = await conversion.json() as { items: Row[] };
    assert.equal(body.items[0].amount, "12.34");
    assert.equal((await request(baseUrl, "/api/budgets/analysis?month=2026-03")).status, 403);
  }, new CurrencyMemoryDatabase(), true, "employee");
});

async function request(baseUrl: string, path: string, method = "GET", body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test("health and employee endpoints validate and persist the full employee workflow", async () => {
  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/health")).status, 200);
    assert.deepEqual(await (await request(baseUrl, "/api/employees")).json(), []);
    assert.equal((await request(baseUrl, "/api/employees", "POST", {
      id: "EMP-001", name: " ", role: "Engineer", initials: "AA", salary: -1, department: "Engineering"
    })).status, 400);

    const created = await request(baseUrl, "/api/employees", "POST", {
      id: "EMP-001", name: "Avery Adams", role: "Engineer", initials: "AA",
      salary: 5000, department: "Engineering"
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).status, "Pending");
    assert.equal((await request(baseUrl, "/api/employees", "POST", {
      id: "EMP-001", name: "Avery Adams", role: "Engineer", initials: "AA",
      salary: 5000, department: "Engineering"
    })).status, 409);

    assert.equal((await request(baseUrl, "/api/employees/EMP-001", "PUT", {
      name: "Avery A.", role: "Senior Engineer", initials: "AA", salary: 6500, department: "Engineering"
    })).status, 400);
    const updated = await request(baseUrl, "/api/employees/EMP-001", "PUT", {
      name: "Avery A.", role: "Senior Engineer", initials: "AA",
      salary: 6500, status: "Pending", department: "Engineering"
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).salary, "6500");
    assert.equal((await request(baseUrl, "/api/employees/EMP-404", "PUT", {
      name: "Avery A.", role: "Senior Engineer", initials: "AA", salary: 6500,
      status: "Pending", department: "Engineering"
    })).status, 404);

    const retiredStatusAction = await request(baseUrl, "/api/employees/EMP-001/status", "PATCH", { status: "Paid" });
    assert.equal(retiredStatusAction.status, 410);
    const payroll = await request(baseUrl, "/api/payroll/run", "POST");
    assert.equal(payroll.status, 410);
    const employeesAfterPayroll = await (await request(baseUrl, "/api/employees")).json() as Row[];
    assert.equal(employeesAfterPayroll[0].status, "Pending");

    assert.equal((await request(baseUrl, "/api/employees/EMP-001", "DELETE")).status, 200);
    assert.equal((await request(baseUrl, "/api/employees/EMP-001", "DELETE")).status, 404);
  });
});

test("budget summaries use decimal arithmetic and distinguish missing rates", () => {
  assert.deepEqual(summarizeBudget("0", ["0.00"], ["12.00"], "USD"), {
    budgetAmount: "0.00", actualAmount: "0.00", pendingAmount: "12.00",
    remainingAmount: "0.00", utilizationPercent: "0.00", status: "on_track"
  });
  assert.equal(summarizeBudget("100", ["79.995"], ["30"], "USD").actualAmount, "80.00");
  assert.equal(summarizeBudget("100", ["80"], ["50"], "USD").status, "near_limit");
  assert.equal(summarizeBudget("100", ["100.01"], ["50"], "USD").status, "over_budget");
  assert.equal(summarizeBudget("100", ["80"], ["25"], "USD").actualAmount, "80.00");
  assert.equal(summarizeBudget("100", null, ["4.25"], "USD").status, "rate_required");
  assert.equal(summarizeBudget("100", null, ["4.25"], "USD").actualAmount, null);
});

test("budget endpoints persist plans and report approved, pending, unbudgeted, and unavailable-rate expenses", async () => {
  const database = new BudgetMemoryDatabase();
  database.legalEntities.push({
    id: "LE-BUDGET", name: "Northstar US", country_code: "US", currency_code: "USD", timezone: "UTC"
  });
  database.expenses.push(
    { id: "EXP-APPROVED", title: "Flight", category: "Travel", date: "2026-01-15", amount: "80.00", currency_code: "USD", status: "Approved", employee_id: null },
    { id: "EXP-PENDING", title: "Taxi", category: "Travel", date: "2026-01-16", amount: "25.00", currency_code: "USD", status: "Pending", employee_id: null },
    { id: "EXP-REJECTED", title: "Rejected", category: "Travel", date: "2026-01-17", amount: "100.00", currency_code: "USD", status: "Rejected", employee_id: null },
    { id: "EXP-UNBUDGETED", title: "Hotel", category: "Lodging", date: "2026-01-18", amount: "40.00", currency_code: "EUR", status: "Approved", employee_id: null }
  );
  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/budgets?month=invalid")).status, 400);
    const invalid = await request(baseUrl, "/api/budgets", "POST", {
      periodMonth: "2026-01", category: "Travel", amount: "20", currencyCode: "ZZZ"
    });
    assert.equal(invalid.status, 400);

    const created = await request(baseUrl, "/api/budgets", "POST", {
      periodMonth: "2026-01", category: "Travel", amount: "100.00",
      currencyCode: "USD", createdBy: "Finance"
    });
    assert.equal(created.status, 201);
    const budget = await created.json() as Row;
    assert.equal(budget.amount, "100.0000");
    assert.equal((await request(baseUrl, "/api/budgets", "POST", {
      periodMonth: "2026-01", category: "travel", amount: "50", currencyCode: "USD"
    })).status, 409);
    assert.equal((await request(baseUrl, "/api/budgets", "POST", {
      periodMonth: "2026-01", category: "Travel", amount: "50", currencyCode: "USD",
      legalEntityId: "LE-BUDGET"
    })).status, 409);

    const savedBudgets = await (await request(baseUrl, "/api/budgets?month=2026-01")).json() as Row[];
    assert.equal(savedBudgets.length, 1);
    assert.equal(savedBudgets[0].id, budget.id);

    const analysis = await (await request(baseUrl, "/api/budgets/analysis?month=2026-01")).json() as Row;
    const items = analysis.items as Row[];
    const travel = items.find(item => item.category === "Travel")!;
    const lodging = items.find(item => item.category === "Lodging")!;
    assert.equal(travel.actualAmount, "80.00");
    assert.equal(travel.pendingAmount, "25.00");
    assert.equal(travel.status, "near_limit");
    assert.deepEqual(travel.actualRateTypes, ["identity"]);
    assert.equal(lodging.unbudgeted, true);
    assert.equal(lodging.actualAmount, null);
    assert.equal(lodging.actualMissingCount, 1);

    const updated = await request(baseUrl, `/api/budgets/${budget.id}`, "PUT", {
      periodMonth: "2026-01", category: "Travel", amount: "75", currencyCode: "USD"
    });
    assert.equal(updated.status, 200);
    const updatedAnalysis = await (await request(baseUrl, "/api/budgets/analysis?month=2026-01")).json() as Row;
    const updatedTravel = (updatedAnalysis.items as Row[]).find(item => item.category === "Travel")!;
    assert.equal(updatedTravel.status, "over_budget");
    assert.equal(updatedTravel.remainingAmount, "-5.00");

    assert.equal((await request(baseUrl, `/api/budgets/${budget.id}`, "DELETE")).status, 200);
    assert.equal((await request(baseUrl, `/api/budgets/${budget.id}`, "DELETE")).status, 404);
  }, database);
});

test("configures legal entities and departments and assigns employees without inventing payroll history", async () => {
  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/legal-entities", "POST", {
      name: "Northstar US", countryCode: "USA", currencyCode: "USD", timezone: "America/New_York"
    })).status, 400);
    const entityResponse = await request(baseUrl, "/api/legal-entities", "POST", {
      name: "Northstar US", countryCode: "US", currencyCode: "USD", timezone: "America/New_York"
    });
    assert.equal(entityResponse.status, 201);
    const entity = await entityResponse.json() as Row;

    const departmentResponse = await request(baseUrl, "/api/departments", "POST", {
      name: "Finance", legalEntityId: entity.id
    });
    assert.equal(departmentResponse.status, 201);
    const department = await departmentResponse.json() as Row;

    const employeeResponse = await request(baseUrl, "/api/employees", "POST", {
      id: "EMP-LOCAL-001", name: "Morgan Lee", role: "Analyst", initials: "ML",
      salary: 5200, department: "Finance", countryCode: "US",
      legalEntityId: entity.id, departmentId: department.id,
      salaryCurrency: "USD", startDate: "2026-01-01"
    });
    assert.equal(employeeResponse.status, 201);
    const createdEmployee = await employeeResponse.json() as Row;
    assert.equal(createdEmployee.legalEntityName, "Northstar US");
    assert.equal(createdEmployee.department, "Finance");
    const jurisdictionChange = await request(baseUrl, `/api/legal-entities/${entity.id}`, "PUT", {
      name: "Northstar US", countryCode: "US", currencyCode: "CAD", timezone: "America/New_York"
    });
    assert.equal(jurisdictionChange.status, 409);

    const employees = await (await request(baseUrl, "/api/employees")).json() as Row[];
    assert.equal(employees[0].legalEntityName, "Northstar US");
    assert.equal(employees[0].department, "Finance");
    assert.equal(employees[0].salaryCurrency, "USD");
    assert.equal((await request(baseUrl, "/api/payroll/history")).status, 200);
    assert.deepEqual(await (await request(baseUrl, "/api/payroll/history")).json(), []);
  });
});

test("expense endpoints validate, update, and return joined employee data", async () => {
  await withApi(async baseUrl => {
    assert.equal((await request(baseUrl, "/api/expenses")).status, 200);
    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-30", amount: 40
    })).status, 400);
    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-28", amount: -1
    })).status, 400);
    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-28",
      amount: 40, employeeId: "EMP-404"
    })).status, 400);

    const created = await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-28",
      amount: "40.125", currencyCode: "EUR", employeeId: null, status: "Approved"
    });
    assert.equal(created.status, 201);
    const savedExpense = await created.json() as Row;
    assert.equal(savedExpense.date, "2026-02-28");
    assert.equal(savedExpense.amount, "40.125");
    assert.equal(savedExpense.currencyCode, "EUR");
    assert.equal(savedExpense.status, "Pending");
    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-28", amount: 40
    })).status, 409);

    assert.equal((await request(baseUrl, "/api/expenses/EXP-404", "PUT", {
      title: "Client travel", category: "Travel", date: "2026-03-01",
      amount: 65, status: "Pending", employeeId: null
    })).status, 404);
    const updated = await request(baseUrl, "/api/expenses/EXP-001", "PUT", {
      title: "Client travel", category: "Travel", date: "2026-03-01",
      amount: "65.25", currencyCode: "CAD", status: "Rejected", employeeId: null
    });
    assert.equal(updated.status, 200);
    const updatedExpense = await updated.json() as Row;
    assert.equal(updatedExpense.amount, "65.25");
    assert.equal(updatedExpense.currencyCode, "CAD");

    assert.equal((await request(baseUrl, "/api/expenses/EXP-001/status", "PATCH", { status: "Approved" })).status, 410);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001/decision", "POST", {
      decision: "Rejected", reviewerName: "", comment: ""
    })).status, 400);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001/decision", "POST", {
      decision: "Rejected", reviewerName: "Finance reviewer"
    })).status, 400);

    const approved = await request(baseUrl, "/api/expenses/EXP-001/decision", "POST", {
      decision: "Approved", reviewerName: "Finance reviewer", comment: "Receipt checked"
    });
    assert.equal(approved.status, 200);
    const approvedExpense = await approved.json() as Row;
    assert.equal(approvedExpense.status, "Approved");
    assert.equal((approvedExpense.review as Row).reviewerName, "Test Owner");
    assert.equal((approvedExpense.review as Row).comment, "Receipt checked");
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001/decision", "POST", {
      decision: "Rejected", reviewerName: "Second reviewer", comment: "Already approved"
    })).status, 409);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001", "PUT", {
      title: "Altered", category: "Travel", date: "2026-03-01",
      amount: "65.25", currencyCode: "CAD", employeeId: null
    })).status, 409);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001", "DELETE")).status, 409);

    const deletable = await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-002", title: "Pending stationery", category: "Office", date: "2026-03-02",
      amount: "12.5", currencyCode: "USD"
    });
    assert.equal(deletable.status, 201);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-002", "DELETE")).status, 200);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-002", "DELETE")).status, 404);

    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-003", title: "Unclear receipt", category: "Office", date: "2026-03-03",
      amount: "18", currencyCode: "USD"
    })).status, 201);
    const rejected = await request(baseUrl, "/api/expenses/EXP-003/decision", "POST", {
      decision: "Rejected", reviewerName: "Finance reviewer", comment: "Receipt is missing"
    });
    assert.equal(rejected.status, 200);
    const rejectedExpense = await rejected.json() as Row;
    assert.equal(rejectedExpense.status, "Rejected");
    assert.equal((rejectedExpense.review as Row).comment, "Receipt is missing");
    assert.equal((await request(baseUrl, "/api/expenses/EXP-003", "DELETE")).status, 409);

    const expenses = await (await request(baseUrl, "/api/expenses")).json() as Row[];
    assert.equal(expenses.length, 2);
    assert.equal(expenses.find(expense => expense.id === "EXP-001")?.title, "Client travel");
  });
});

test("malformed JSON and unknown routes return client errors", async () => {
  await withApi(async baseUrl => {
    const preflight = await fetch(`${baseUrl}/api/employees`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://127.0.0.1:5173",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "content-type"
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://127.0.0.1:5173");

    const malformed = await fetch(`${baseUrl}/api/employees`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{invalid"
    });
    assert.equal(malformed.status, 400);
    assert.equal((await request(baseUrl, "/api/missing")).status, 404);
  });
});

test("stores reporting currency and converts using effective-dated direct and USD-cross rates", async () => {
  const database = new CurrencyMemoryDatabase();
  await withApi(async baseUrl => {
    assert.deepEqual(await (await request(baseUrl, "/api/reporting-currency")).json(), { currencyCode: "USD" });
    assert.equal((await request(baseUrl, "/api/reporting-currency", "PUT", { currencyCode: "US" })).status, 400);
    assert.deepEqual(
      await (await request(baseUrl, "/api/reporting-currency", "PUT", { currencyCode: "gbp" })).json(),
      { currencyCode: "GBP" }
    );
    assert.equal((await request(baseUrl, "/api/reporting-currency", "PUT", { currencyCode: "ZZZ" })).status, 400);

    const createRate = (fromCurrency: string, toCurrency: string, rate: string, effectiveFrom: string, rateType: "demo" | "verified", sourceName: string) =>
      request(baseUrl, "/api/exchange-rates", "POST", {
        fromCurrency, toCurrency, rate, effectiveFrom, rateType, sourceName,
        sourceUrl: rateType === "verified" ? "https://rates.example.test/source" : null
      });
    assert.equal((await request(baseUrl, "/api/exchange-rates", "POST", {
      fromCurrency: "USD", toCurrency: "GBP", rate: "0.8", effectiveFrom: "2026-01-01",
      rateType: "verified", sourceName: "No evidence"
    })).status, 400);
    assert.equal((await createRate("USD", "GBP", "0.8", "2026-01-01", "demo", "Illustrative rate")).status, 201);
    assert.equal((await createRate("USD", "GBP", "0.9", "2026-02-01", "verified", "Treasury feed")).status, 201);
    assert.equal((await createRate("EUR", "USD", "1.1", "2026-01-01", "verified", "Bank statement")).status, 201);
    assert.equal((await createRate("GBP", "CAD", "1.25", "2026-01-01", "verified", "Treasury feed")).status, 201);

    const conversionResponse = await request(baseUrl, "/api/reporting-conversions", "POST", {
      items: [
        { id: "old-usd", amount: "10.00625", currencyCode: "USD", effectiveDate: "2026-01-15" },
        { id: "new-usd", amount: "10", currencyCode: "USD", effectiveDate: "2026-03-01" },
        { id: "cross-eur", amount: "10", currencyCode: "EUR", effectiveDate: "2026-02-15" },
        { id: "inverse-cad", amount: "10", currencyCode: "CAD", effectiveDate: "2026-02-15" },
        { id: "missing", amount: "10", currencyCode: "JPY", effectiveDate: "2026-01-15" }
      ]
    });
    assert.equal(conversionResponse.status, 200);
    const conversions = await conversionResponse.json() as { currencyCode: string; items: Row[] };
    assert.equal(conversions.currencyCode, "GBP");
    assert.equal(conversions.items.find(row => row.id === "old-usd")?.amount, "8.01");
    assert.equal(conversions.items.find(row => row.id === "old-usd")?.rateType, "demo");
    assert.equal(conversions.items.find(row => row.id === "new-usd")?.amount, "9.00");
    assert.equal(conversions.items.find(row => row.id === "new-usd")?.rateType, "verified");
    assert.equal(conversions.items.find(row => row.id === "cross-eur")?.amount, "9.90");
    assert.equal(conversions.items.find(row => row.id === "cross-eur")?.rateType, "verified");
    assert.equal(conversions.items.find(row => row.id === "inverse-cad")?.amount, "8.00");
    assert.equal(conversions.items.find(row => row.id === "missing")?.amount, null);
    assert.equal((await request(baseUrl, "/api/exchange-rates")).status, 200);
    assert.equal(database.rates.length, 4);
  }, database as unknown as MemoryDatabase);
});

function compensation(overrides: Partial<CompensationInput> = {}): CompensationInput {
  return {
    id: "COMP-BASE",
    code: "BASE_SALARY",
    name: "Base salary",
    componentType: "earning",
    calculationMethod: "fixed",
    amount: 5000,
    percentageBasis: null,
    currencyCode: "USD",
    frequency: "monthly",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    isStatutory: false,
    jurisdictionCode: null,
    sourceUrl: null,
    sourceVerifiedOn: null,
    reviewedBy: null,
    status: "reviewed",
    ...overrides
  };
}

test("calculates configured payroll components across supported frequencies and currencies", () => {
  const base = compensation();
  const earning = compensation({
    id: "COMP-ALLOWANCE",
    code: "ALLOWANCE",
    name: "Monthly allowance",
    amount: 500,
    effectiveFrom: "2026-01-01"
  });
  const statutoryDeduction = compensation({
    id: "COMP-STATUTORY",
    code: "LOCAL_DEDUCTION",
    name: "Configured statutory deduction",
    componentType: "deduction",
    calculationMethod: "percentage",
    amount: 10,
    percentageBasis: "base_salary",
    isStatutory: true,
    jurisdictionCode: "US",
    sourceUrl: "https://www.irs.gov/",
    sourceVerifiedOn: "2026-01-01",
    reviewedBy: "Local reviewer",
    effectiveFrom: "2026-01-01"
  });
  const employerContribution = compensation({
    id: "COMP-EMPLOYER",
    code: "EMPLOYER_CONTRIBUTION",
    name: "Employer contribution",
    componentType: "employer_contribution",
    calculationMethod: "percentage",
    amount: 3,
    percentageBasis: "gross_earnings",
    effectiveFrom: "2026-01-01"
  });
  const monthly = calculatePayroll(
    [base, earning, statutoryDeduction, employerContribution],
    5000,
    "USD",
    { startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly" }
  );
  assert.equal(monthly.grossEarnings, "5500.00");
  assert.equal(monthly.totalDeductions, "500.00");
  assert.equal(monthly.employerContributions, "165.00");
  assert.equal(monthly.netAmount, "5000.00");

  const frequencyResults = (["semi_monthly", "biweekly", "weekly"] as const).map(frequency =>
    calculatePayroll([base], 5000, "USD", {
      startDate: "2026-01-01",
      endDate: "2026-01-15",
      frequency
    }).grossEarnings
  );
  assert.deepEqual(frequencyResults, ["2500.00", "2307.69", "1153.85"]);
  assert.equal(calculatePayroll([compensation({ currencyCode: "JPY" })], 5000, "JPY", {
    startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly"
  }).grossEarnings, "5000");
});

test("keeps high-value payroll arithmetic exact beyond JavaScript safe integer precision", () => {
  const exact = calculatePayroll(
    [compensation({ amount: "900719925474.09" })],
    "900719925474.09",
    "USD",
    { startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly" }
  );
  assert.equal(exact.grossEarnings, "900719925474.09");
  assert.equal(exact.netAmount, "900719925474.09");
});

test("blocks unreviewed statutory rules, currency mismatches, and negative net pay", () => {
  const base = compensation();
  assert.throws(
    () => calculatePayroll([base, compensation({
      id: "COMP-DRAFT",
      code: "DRAFT_RULE",
      componentType: "deduction",
      calculationMethod: "percentage",
      amount: 10,
      percentageBasis: "base_salary",
      isStatutory: true,
      jurisdictionCode: "US",
      sourceUrl: "https://www.irs.gov/",
      sourceVerifiedOn: "2026-01-01",
      status: "draft"
    })], 5000, "USD", { startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly" }),
    PayrollConfigurationError
  );
  assert.throws(
    () => calculatePayroll([base, compensation({
      id: "COMP-EUR",
      code: "EUR_ALLOWANCE",
      currencyCode: "EUR",
      effectiveFrom: "2026-01-01"
    })], 5000, "USD", { startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly" }),
    /uses EUR/
  );
  assert.throws(
    () => calculatePayroll([base, compensation({
      id: "COMP-OVERDEDUCTION",
      code: "OVERDEDUCTION",
      componentType: "deduction",
      amount: 110,
      calculationMethod: "percentage",
      percentageBasis: "base_salary",
      effectiveFrom: "2026-01-01"
    })], 5000, "USD", { startDate: "2026-01-01", endDate: "2026-01-31", frequency: "monthly" }),
    /exceed gross earnings/
  );
});

test("runs ordered SQL migrations once and records legacy-safe payroll schema", async () => {
  const applied = new Set<string>();
  const statements: string[] = [];
  let releases = 0;
  const client = {
    async query(statement: string, values: unknown[] = []) {
      statements.push(statement);
      const sql = statement.replace(/\s+/g, " ").trim().toUpperCase();
      if (sql === "SELECT VERSION FROM SCHEMA_MIGRATIONS") {
        return { rows: [...applied].map(version => ({ version })), rowCount: applied.size };
      }
      if (sql.startsWith("INSERT INTO SCHEMA_MIGRATIONS")) {
        applied.add(String(values[0]));
      }
      return { rows: [], rowCount: 0 };
    },
    release() {
      releases += 1;
    }
  };
  const database = { connect: async () => client };
  await runMigrations(database as unknown as Parameters<typeof runMigrations>[0]);
  await runMigrations(database as unknown as Parameters<typeof runMigrations>[0]);

  assert.deepEqual([...applied].sort(), [
    "000_core", "001_employee_payroll", "002_currency_and_exchange_rates",
    "003_expense_workflows_budgets", "004_workspace_security",
    "005_payroll_compliance_foundation", "006_nepal_payroll_foundation",
    "007_identity_mfa_security", "008_payroll_financial_controls",
    "009_nepal_payment_adapter_foundation", "010_multi_country_foundation",
    "011_accounting_foundation", "012_accounting_integrity_controls",
    "013_accounting_allocation_integrity", "014_general_ledger_engine",
    "015_general_ledger_crud"
  ]);
  assert.equal(releases, 2);
  assert.equal(statements.filter(statement => statement === "COMMIT").length, 16);
  const payrollMigration = statements.find(statement => statement.includes("INSERT INTO employee_compensation_components")) ?? "";
  assert.match(payrollMigration, /WHERE NOT EXISTS/i);
  assert.match(payrollMigration, /CURRENT_DATE/i);
  assert.doesNotMatch(payrollMigration, /INSERT INTO payroll_periods/i);
  const expenseWorkflowMigration = statements.find(statement => statement.includes("CREATE TABLE IF NOT EXISTS expense_approvals")) ?? "";
  assert.match(expenseWorkflowMigration, /CREATE TABLE IF NOT EXISTS expense_budgets/i);
  assert.match(expenseWorkflowMigration, /ON DELETE CASCADE/i);
  const accountingMigration = statements.find(statement => statement.includes("CREATE TABLE IF NOT EXISTS accounting_companies")) ?? "";
  assert.match(accountingMigration, /CREATE TABLE IF NOT EXISTS accounting_vouchers/i);
  assert.match(accountingMigration, /CREATE TABLE IF NOT EXISTS tally_sync_queue/i);
  assert.match(accountingMigration, /ENABLE ROW LEVEL SECURITY/i);
  const accountingIntegrityMigration = statements.find(statement => statement.includes("prevent_accounting_sync_log_mutation")) ?? "";
  assert.match(accountingIntegrityMigration, /FOREIGN KEY \(workspace_id, accounting_voucher_id, accounting_company_id, legal_entity_id\)/i);
  assert.match(accountingIntegrityMigration, /synchronization logs are append-only/i);
  const accountingAllocationMigration = statements.find(statement => statement.includes("cost_centres_same_entity_department")) ?? "";
  assert.match(accountingAllocationMigration, /Activated ledger mappings cannot be deleted/i);
  const generalLedgerMigration = statements.find(statement => statement.includes("CREATE TABLE IF NOT EXISTS accounting_journals")) ?? "";
  assert.match(generalLedgerMigration, /CREATE TABLE IF NOT EXISTS accounting_journal_lines/i);
  assert.match(generalLedgerMigration, /guard_accounting_journal_transition/i);
  assert.match(generalLedgerMigration, /Posted journal entries are immutable/i);
  assert.match(generalLedgerMigration, /Only an approver can approve a journal/i);
  assert.match(generalLedgerMigration, /account_name_snapshot/i);
  assert.match(generalLedgerMigration, /FORCE ROW LEVEL SECURITY/i);
  const generalLedgerCrudMigration = statements.find(statement => statement.includes("accounting_journals_delete_draft")) ?? "";
  assert.match(generalLedgerCrudMigration, /status = 'draft'/i);
  assert.match(generalLedgerCrudMigration, /created_by_user_id/i);
  assert.match(generalLedgerCrudMigration, /accounting_journal_lines_delete_draft/i);
});

test("creates payroll periods, snapshots compensation, requires statutory review, and records approvals", async () => {
  const database = new MemoryDatabase();
  await withApi(async baseUrl => {
    const entityResponse = await request(baseUrl, "/api/legal-entities", "POST", {
      name: "Northstar US",
      countryCode: "US",
      currencyCode: "USD",
      timezone: "America/New_York"
    });
    assert.equal(entityResponse.status, 201);
    const entity = await entityResponse.json() as Row;

    const departmentResponse = await request(baseUrl, "/api/departments", "POST", {
      name: "Engineering",
      legalEntityId: entity.id
    });
    assert.equal(departmentResponse.status, 201);
    const department = await departmentResponse.json() as Row;

    const employeeResponse = await request(baseUrl, "/api/employees", "POST", {
      id: "EMP-PAY-001",
      name: "Avery Adams",
      role: "Engineer",
      initials: "AA",
      salary: 5000,
      salaryCurrency: "USD",
      salaryEffectiveFrom: "2026-12-01",
      status: "Pending",
      employmentStatus: "active",
      countryCode: "US",
      legalEntityId: entity.id,
      departmentId: department.id,
      department: "Engineering"
    });
    assert.equal(employeeResponse.status, 201);
    const employee = await employeeResponse.json() as Row;
    assert.equal(employee.salaryCurrency, "USD");
    assert.equal(employee.countryCode, "US");

    const allowanceResponse = await request(baseUrl, `/api/employees/${employee.id}/compensation-components`, "POST", {
      code: "MONTHLY_ALLOWANCE",
      name: "Monthly allowance",
      componentType: "earning",
      calculationMethod: "fixed",
      amount: 500,
      percentageBasis: null,
      currencyCode: "USD",
      frequency: "monthly",
      effectiveFrom: "2026-12-01",
      isStatutory: false
    });
    assert.equal(allowanceResponse.status, 201);

    const statutoryResponse = await request(baseUrl, `/api/employees/${employee.id}/compensation-components`, "POST", {
      code: "LOCAL_DEDUCTION",
      name: "Configured local deduction",
      componentType: "deduction",
      calculationMethod: "percentage",
      amount: 10,
      percentageBasis: "base_salary",
      currencyCode: "USD",
      frequency: "monthly",
      effectiveFrom: "2026-12-01",
      isStatutory: true,
      jurisdictionCode: "US",
      sourceUrl: "https://www.irs.gov/",
      sourceVerifiedOn: "2026-12-01"
    });
    assert.equal(statutoryResponse.status, 201);
    const statutory = await statutoryResponse.json() as Row;
    assert.equal(statutory.status, "draft");

    const periodResponse = await request(baseUrl, "/api/payroll/periods", "POST", {
      legalEntityId: entity.id,
      name: "December 2026",
      frequency: "monthly",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      payDate: "2027-01-05"
    });
    assert.equal(periodResponse.status, 201);
    const period = await periodResponse.json() as Row;
    assert.equal(period.status, "draft");

    assert.equal((await request(baseUrl, `/api/payroll/periods/${period.id}/calculate`, "POST")).status, 409);
    const review = await request(baseUrl, `/api/compensation-components/${statutory.id}/review`, "POST", {
      reviewerName: "Local payroll reviewer"
    });
    assert.equal(review.status, 200);

    const calculation = await request(baseUrl, `/api/payroll/periods/${period.id}/calculate`, "POST");
    assert.equal(calculation.status, 200);
    const calculated = await calculation.json() as { items: Row[]; status: string };
    assert.equal(calculated.items.length, 1);
    assert.equal(calculated.items[0].grossEarnings, "5500.00");
    assert.equal(calculated.items[0].totalDeductions, "500.00");
    assert.equal(calculated.items[0].netAmount, "5000.00");

    const submission = await request(baseUrl, `/api/payroll/periods/${period.id}/submit`, "POST", {
      actorName: "Payroll preparer",
      comment: "Ready for review"
    });
    assert.equal(submission.status, 200);
    assert.equal((await submission.json() as Row).status, "pending_approval");

    const approval = await request(baseUrl, `/api/payroll/periods/${period.id}/approve`, "POST", {
      actorName: "Payroll approver",
      comment: "Reviewed"
    });
    assert.equal(approval.status, 200);
    const approved = await approval.json() as { status: string; approvals: Row[] };
    assert.equal(approved.status, "approved");
    assert.equal(approved.approvals.length, 2);
    assert.equal(approved.approvals[1].identityVerified, false);

    const history = await request(baseUrl, "/api/payroll/history");
    assert.equal(history.status, 200);
    const records = await history.json() as Row[];
    assert.equal(records.length, 1);
    assert.equal(records[0].netTotal, "5000");
  }, database);
});

test("allows same-origin POST requests, rejects unlisted cross-origin POSTs, and exports default Express app", async () => {
  assert.equal(typeof defaultApp, "function");
  await withApi(async baseUrl => {
    const sameOrigin = await fetch(`${baseUrl}/api/employees`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    assert.equal(sameOrigin.status, 401);

    const crossOrigin = await fetch(`${baseUrl}/api/employees`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    assert.equal(crossOrigin.status, 403);
    assert.deepEqual(await crossOrigin.json(), { message: "Request origin is not allowed" });
  }, new MemoryDatabase(), false);
});
