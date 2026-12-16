# Payday API

Express + PostgreSQL REST API for the Payday dashboard.

## Setup

1. Create a PostgreSQL database named `payday` in pgAdmin.
2. Copy `.env.example` to `.env`.
3. Update `DATABASE_URL` or the individual `PG*` values.
4. Install dependencies and start:

```bash
cd backend
npm install
npm run dev
```

The API starts at `http://localhost:3001`.

Tables and sample data are created automatically on startup.
The API allows the Vite origins `http://localhost:5173` and `http://127.0.0.1:5173` by default. Set `CORS_ORIGIN` to a comma-separated origin list when deploying elsewhere.

## Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Check API and PostgreSQL connectivity |
| GET | `/api/employees` | List employees |
| POST | `/api/employees` | Create an employee |
| PUT | `/api/employees/:id` | Update an employee |
| DELETE | `/api/employees/:id` | Delete an employee |
| PATCH | `/api/employees/:id/status` | Update employee status |
| POST | `/api/payroll/run` | Mark all pending employee records as paid |
| GET | `/api/expenses` | List expenses |
| POST | `/api/expenses` | Create an expense |
| PUT | `/api/expenses/:id` | Update an expense |
| DELETE | `/api/expenses/:id` | Delete an expense |
| PATCH | `/api/expenses/:id/status` | Update expense status |

Employee and expense inputs are validated by the API before database writes. Payroll run only updates stored statuses; it does not initiate a payment.

Run API tests with `npm test` from this directory, or run the frontend and API suites together from the repository root with `npm run test:all`.
