import pg from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const { Pool } = pg;

if (!process.env.DATABASE_URL && !process.env.PGPASSWORD) {
  throw new Error(
    "PostgreSQL password is missing. Copy backend/.env.example to backend/.env and set PGPASSWORD."
  );
}

export const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.PGHOST ?? "localhost",
        port: Number(process.env.PGPORT ?? 5432),
        database: process.env.PGDATABASE ?? "payday",
        user: process.env.PGUSER ?? "postgres",
        password: process.env.PGPASSWORD
      }
);

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      initials TEXT NOT NULL,
      salary NUMERIC NOT NULL CHECK (salary >= 0),
      status TEXT NOT NULL CHECK (status IN ('Paid', 'Pending')),
      department TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      date DATE NOT NULL,
      amount NUMERIC NOT NULL CHECK (amount >= 0),
      status TEXT NOT NULL CHECK (status IN ('Approved', 'Pending', 'Rejected')),
      employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL
    );

    ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL;
  `);

  await pool.query(`
    INSERT INTO employees (id, name, role, initials, salary, status, department)
    VALUES
      ('EMP-001', 'Olivia Rhye', 'Product Designer', 'OR', 7200, 'Paid', 'Design'),
      ('EMP-002', 'Phoenix Baker', 'Engineering Lead', 'PB', 9800, 'Paid', 'Engineering'),
      ('EMP-003', 'Lana Steiner', 'Marketing Manager', 'LS', 6800, 'Pending', 'Marketing'),
      ('EMP-004', 'Demi Wilkinson', 'UX Researcher', 'DW', 6400, 'Paid', 'Design'),
      ('EMP-005', 'Candice Wu', 'Frontend Developer', 'CW', 8100, 'Pending', 'Engineering')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO expenses (id, title, category, date, amount, status)
    VALUES
      ('EXP-204', 'Team offsite lunch', 'Travel & meals', '2026-12-08', 480, 'Approved'),
      ('EXP-203', 'Figma annual plan', 'Software', '2026-12-07', 240, 'Pending'),
      ('EXP-202', 'Client workshop travel', 'Travel & meals', '2026-12-05', 365, 'Approved'),
      ('EXP-201', 'Office supplies', 'Operations', '2026-12-03', 128, 'Pending')
    ON CONFLICT (id) DO NOTHING;
  `);
}
