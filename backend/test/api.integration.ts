import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { AddressInfo } from "node:net";

process.env.PGPASSWORD = process.env.PGPASSWORD || "test";
const { createApp } = await import("../src/index.ts");

type Row = Record<string, unknown>;

class MemoryDatabase {
  employees: Row[] = [];
  expenses: Row[] = [];

  async query(statement: string, values: unknown[] = []) {
    const sql = statement.replace(/\s+/g, " ").trim().toUpperCase();
    const result = (rows: Row[] = []) => ({ rows: rows.map(row => ({ ...row })), rowCount: rows.length });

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
      const [id, name, role, initials, salary, status, department] = values;
      if (this.employees.some(item => item.id === id)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      const employee = { id, name, role, initials, salary, status, department };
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
      const employee = this.employees.find(item => item.id === values[6]);
      if (!employee) return result();
      Object.assign(employee, {
        name: values[0], role: values[1], initials: values[2],
        salary: values[3], status: values[4], department: values[5]
      });
      return result([employee]);
    }
    if (sql.startsWith("DELETE FROM EMPLOYEES")) {
      const index = this.employees.findIndex(item => item.id === values[0]);
      if (index < 0) return result();
      return result(this.employees.splice(index, 1));
    }
    if (sql.startsWith("INSERT INTO EXPENSES")) {
      const [id, title, category, date, amount, status, employee_id] = values;
      if (this.expenses.some(item => item.id === id)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      if (employee_id && !this.employees.some(item => item.id === employee_id)) {
        throw Object.assign(new Error("employee missing"), { code: "23503" });
      }
      const expense = { id, title, category, date, amount, status, employee_id };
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
      const expense = this.expenses.find(item => item.id === values[6]);
      if (!expense) return result();
      Object.assign(expense, {
        title: values[0], category: values[1], date: values[2], amount: values[3],
        status: values[4], employee_id: values[5]
      });
      return result([expense]);
    }
    if (sql.startsWith("DELETE FROM EXPENSES")) {
      const index = this.expenses.findIndex(item => item.id === values[0]);
      if (index < 0) return result();
      return result(this.expenses.splice(index, 1));
    }
    throw new Error(`Unexpected SQL in API test: ${sql}`);
  }

  private joinExpense(expense: Row): Row {
    const employee = this.employees.find(item => item.id === expense.employee_id);
    return { ...expense, employee_name: employee?.name ?? null };
  }
}

async function withApi(run: (baseUrl: string) => Promise<void>) {
  const database = new MemoryDatabase();
  const server = createApp(database as unknown as Parameters<typeof createApp>[0]).listen(0);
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
    assert.equal((await updated.json()).salary, 6500);
    assert.equal((await request(baseUrl, "/api/employees/EMP-404", "PUT", {
      name: "Avery A.", role: "Senior Engineer", initials: "AA", salary: 6500,
      status: "Pending", department: "Engineering"
    })).status, 404);

    const paid = await request(baseUrl, "/api/employees/EMP-001/status", "PATCH", { status: "Paid" });
    assert.equal(paid.status, 200);
    assert.equal((await paid.json()).status, "Paid");
    assert.equal((await request(baseUrl, "/api/employees/EMP-001/status", "PATCH", { status: 99 })).status, 400);

    await request(baseUrl, "/api/employees/EMP-001/status", "PATCH", { status: "Pending" });
    const payroll = await request(baseUrl, "/api/payroll/run", "POST");
    assert.equal(payroll.status, 200);
    assert.equal((await payroll.json()).updatedCount, 1);
    const employeesAfterPayroll = await (await request(baseUrl, "/api/employees")).json() as Row[];
    assert.equal(employeesAfterPayroll[0].status, "Paid");

    assert.equal((await request(baseUrl, "/api/employees/EMP-001", "DELETE")).status, 200);
    assert.equal((await request(baseUrl, "/api/employees/EMP-001", "DELETE")).status, 404);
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
      amount: 40, employeeId: null
    });
    assert.equal(created.status, 201);
    assert.equal((await created.json()).date, "2026-02-28");
    assert.equal((await request(baseUrl, "/api/expenses", "POST", {
      id: "EXP-001", title: "Flight", category: "Travel", date: "2026-02-28", amount: 40
    })).status, 409);

    assert.equal((await request(baseUrl, "/api/expenses/EXP-404", "PUT", {
      title: "Client travel", category: "Travel", date: "2026-03-01",
      amount: 65, status: "Pending", employeeId: null
    })).status, 404);
    const updated = await request(baseUrl, "/api/expenses/EXP-001", "PUT", {
      title: "Client travel", category: "Travel", date: "2026-03-01",
      amount: 65, status: "Pending", employeeId: null
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).amount, 65);

    const approved = await request(baseUrl, "/api/expenses/EXP-001/status", "PATCH", { status: "Approved" });
    assert.equal(approved.status, 200);
    assert.equal((await approved.json()).status, "Approved");
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001/status", "PATCH", { status: "Unknown" })).status, 400);

    const expenses = await (await request(baseUrl, "/api/expenses")).json() as Row[];
    assert.equal(expenses.length, 1);
    assert.equal(expenses[0].title, "Client travel");
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001", "DELETE")).status, 200);
    assert.equal((await request(baseUrl, "/api/expenses/EXP-001", "DELETE")).status, 404);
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
