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
