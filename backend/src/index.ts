import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { initializeDatabase, pool } from "./db.js";

const port = Number(process.env.PORT ?? 3001);
type ApiDatabase = Pick<Pool, "query">;
const configuredOrigins = process.env.CORS_ORIGIN?.split(",").map(origin => origin.trim()).filter(Boolean);
const corsOrigins = configuredOrigins?.length
  ? configuredOrigins
  : ["http://localhost:5173", "http://127.0.0.1:5173"];

export function createApp(database: ApiDatabase = pool) {
  const app = express();
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json());

  app.get("/api/health", async (_req, res, next) => {
    try {
      await database.query("SELECT 1");
      res.json({ status: "ok", database: "connected" });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/employees", async (_req, res, next) => {
    try {
      const result = await database.query("SELECT * FROM employees ORDER BY id");
      res.json(result.rows.map(normalizeEmployee));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/employees", async (req, res, next) => {
    try {
      const employee = readEmployee(req.body, true);
      if (!employee) {
        res.status(400).json({ message: "Invalid employee data" });
        return;
      }
      const result = await database.query(
        `INSERT INTO employees (id, name, role, initials, salary, status, department)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [employee.id, employee.name, employee.role, employee.initials, employee.salary, employee.status, employee.department]
      );
      res.status(201).json(normalizeEmployee(result.rows[0]));
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/employees/:id", async (req, res, next) => {
    try {
      const employee = readEmployee(req.body, false);
      if (!employee) {
        res.status(400).json({ message: "Invalid employee data" });
        return;
      }
      const result = await database.query(
        `UPDATE employees
         SET name = $1, role = $2, initials = $3, salary = $4, status = $5, department = $6
         WHERE id = $7
         RETURNING *`,
        [employee.name, employee.role, employee.initials, employee.salary, employee.status, employee.department, req.params.id]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Employee not found" });
        return;
      }
      res.json(normalizeEmployee(result.rows[0]));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/employees/:id", async (req, res, next) => {
    try {
      const result = await database.query("DELETE FROM employees WHERE id = $1", [req.params.id]);
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Employee not found" });
        return;
      }
      res.json({ message: "Employee deleted" });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/employees/:id/status", async (req, res, next) => {
    try {
      const status = req.body?.status;
      if (typeof status !== "string" || !["Paid", "Pending"].includes(status)) {
        res.status(400).json({ message: "Status must be Paid or Pending" });
        return;
      }
      const result = await database.query("UPDATE employees SET status = $1 WHERE id = $2 RETURNING *", [status, req.params.id]);
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Employee not found" });
        return;
      }
      res.json(normalizeEmployee(result.rows[0]));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/payroll/run", async (_req, res, next) => {
    try {
      const result = await database.query("UPDATE employees SET status = 'Paid' WHERE status = 'Pending' RETURNING *");
      res.json({ employees: result.rows.map(normalizeEmployee), updatedCount: result.rowCount ?? result.rows.length });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/expenses", async (_req, res, next) => {
    try {
      const result = await database.query(`
        SELECT e.id, e.title, e.category, e.date::text AS date, e.amount, e.status,
               e.employee_id, emp.name AS employee_name
        FROM expenses e
        LEFT JOIN employees emp ON emp.id = e.employee_id
        ORDER BY e.date DESC
      `);
      res.json(result.rows.map(normalizeExpense));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/expenses", async (req, res, next) => {
    try {
      const expense = readExpense(req.body, true);
      if (!expense || !expense.id) {
        res.status(400).json({ message: "Invalid expense data" });
        return;
      }
      await database.query(
        `INSERT INTO expenses (id, title, category, date, amount, status, employee_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [expense.id, expense.title, expense.category, expense.date, expense.amount, expense.status, expense.employeeId]
      );
      const saved = await getExpenseById(database, expense.id);
      res.status(201).json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/expenses/:id/status", async (req, res, next) => {
    try {
      const status = req.body?.status;
      if (typeof status !== "string" || !["Approved", "Pending", "Rejected"].includes(status)) {
        res.status(400).json({ message: "Status must be Approved, Pending, or Rejected" });
        return;
      }
      const result = await database.query("UPDATE expenses SET status = $1 WHERE id = $2 RETURNING *", [status, req.params.id]);
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Expense not found" });
        return;
      }
      const saved = await getExpenseById(database, req.params.id);
      res.json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/expenses/:id", async (req, res, next) => {
    try {
      const expense = readExpense(req.body, false);
      if (!expense) {
        res.status(400).json({ message: "Invalid expense data" });
        return;
      }
      const result = await database.query(
        `UPDATE expenses
         SET title = $1, category = $2, date = $3, amount = $4, status = $5, employee_id = $6
         WHERE id = $7
         RETURNING *`,
        [expense.title, expense.category, expense.date, expense.amount, expense.status, expense.employeeId, req.params.id]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Expense not found" });
        return;
      }
      const saved = await getExpenseById(database, req.params.id);
      res.json(saved);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/expenses/:id", async (req, res, next) => {
    try {
      const result = await database.query("DELETE FROM expenses WHERE id = $1", [req.params.id]);
      if (result.rowCount === 0) {
        res.status(404).json({ message: "Expense not found" });
        return;
      }
      res.json({ message: "Expense deleted" });
    } catch (error) {
      next(error);
    }
  });

  app.use((_req, res) => res.status(404).json({ message: "Route not found" }));

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      res.status(409).json({ message: "An item with this ID already exists" });
      return;
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") {
      res.status(400).json({ message: "The selected employee does not exist" });
      return;
    }
    if (typeof error === "object" && error !== null && "status" in error && error.status === 400) {
      res.status(400).json({ message: "Invalid JSON request body" });
      return;
    }
    console.error(error);
    res.status(500).json({ message: "Internal server error" });
  });

  return app;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readEmployee(value: unknown, includeId: boolean) {
  if (!isRecord(value)) return null;
  const id = includeId ? requiredText(value.id) : undefined;
  const name = requiredText(value.name);
  const role = requiredText(value.role);
  const initials = requiredText(value.initials);
  const department = requiredText(value.department);
  const status = includeId ? value.status ?? "Pending" : value.status;
  if (
    (includeId && !id) || !name || !role || !initials || !department ||
    typeof value.salary !== "number" || !Number.isFinite(value.salary) || value.salary < 0 ||
    typeof status !== "string" || !["Paid", "Pending"].includes(status)
  ) return null;
  return { id, name, role, initials, salary: value.salary, status, department };
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readExpense(value: unknown, includeId: boolean) {
  if (!isRecord(value)) return null;
  const id = includeId ? requiredText(value.id) : undefined;
  const title = requiredText(value.title);
  const category = requiredText(value.category);
  const status = includeId ? value.status ?? "Pending" : value.status;
  const rawEmployeeId = value.employeeId;
  const employeeId = rawEmployeeId == null || rawEmployeeId === "" ? null : requiredText(rawEmployeeId);
  if (
    (includeId && !id) || !title || !category || !validDate(value.date) ||
    typeof value.amount !== "number" || !Number.isFinite(value.amount) || value.amount < 0 ||
    typeof status !== "string" || !["Approved", "Pending", "Rejected"].includes(status) ||
    (rawEmployeeId != null && rawEmployeeId !== "" && !employeeId)
  ) return null;
  return { id, title, category, date: value.date, amount: value.amount, status, employeeId: employeeId ?? null };
}

function normalizeEmployee(row: Record<string, unknown>) {
  return { ...row, salary: Number(row.salary) };
}

function normalizeExpense(row: Record<string, unknown>) {
  const date = row.date instanceof Date ? row.date.toISOString().slice(0, 10) : String(row.date);
  return {
    ...row,
    date,
    amount: Number(row.amount),
    employeeId: row.employee_id ?? row.employeeId ?? null,
    employeeName: row.employee_name ?? row.employeeName ?? null
  };
}

async function getExpenseById(database: ApiDatabase, id: string) {
  const result = await database.query(`
    SELECT e.id, e.title, e.category, e.date::text AS date, e.amount, e.status,
           e.employee_id, emp.name AS employee_name
    FROM expenses e
    LEFT JOIN employees emp ON emp.id = e.employee_id
    WHERE e.id = $1
  `, [id]);
  return normalizeExpense(result.rows[0]);
}

const app = createApp();
const isEntryPoint = process.argv.slice(1).some(argument =>
  !argument.startsWith("-") && import.meta.url === pathToFileURL(resolve(argument)).href
);
if (isEntryPoint) {
  initializeDatabase()
    .then(() => app.listen(port, () => console.log(`Payday API listening on http://localhost:${port}`)))
    .catch((error) => {
      console.error("Failed to initialize PostgreSQL:", error);
      process.exit(1);
    });
}

