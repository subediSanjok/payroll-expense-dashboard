import pg from "pg";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { runMigrations } from "./migrations.js";
import { createTenantAwarePool, withSecurityContext } from "./security-context.js";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const { Pool } = pg;

function assertDatabaseCredentials() {
  if (!process.env.DATABASE_URL && !process.env.PGPASSWORD) {
    throw new Error(
      "PostgreSQL password is missing. Copy backend/.env.example to backend/.env and set PGPASSWORD."
    );
  }
}

if (!process.env.VERCEL) {
  assertDatabaseCredentials();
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
  assertDatabaseCredentials();
  const role = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    `SELECT rolsuper, rolbypassrls
     FROM pg_roles
     WHERE rolname = current_user`
  );
  if (!role.rows[0] || role.rows[0].rolsuper || role.rows[0].rolbypassrls) {
    throw new Error(
      "The application database role must be a non-superuser without BYPASSRLS; use a dedicated PostgreSQL role for Payday."
    );
  }
  await runMigrations(pool);

  const tenantPool = createTenantAwarePool(pool);
  await withSecurityContext({
    workspaceId: "WS-DEFAULT",
    userId: "",
    role: "owner",
    employeeId: null,
    entityIds: [],
    allEntities: true
  }, async () => {
    await tenantPool.query(`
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

    await tenantPool.query(`
      INSERT INTO employee_compensation_components (
        id, employee_id, code, name, component_type, calculation_method, amount,
        currency_code, frequency, effective_from, status
      )
      SELECT
        'COMP-BASE-' || e.id, e.id, 'BASE_SALARY', 'Base salary', 'earning', 'fixed',
        e.salary, 'USD', 'monthly', CURRENT_DATE, 'reviewed'
      FROM employees e
      WHERE NOT EXISTS (
        SELECT 1
        FROM employee_compensation_components c
        WHERE c.employee_id = e.id AND c.code = 'BASE_SALARY'
      )
    `);
  });
}
