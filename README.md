# Payday — Payroll & Expense Dashboard

A compact, responsive admin dashboard built to demonstrate a practical React + TypeScript workflow: Redux Toolkit state, route-level code splitting, accessible UI patterns, and Jest/Testing Library coverage.

## Preview

![Payday dashboard preview](./public/dashboard-preview.svg)

The preview is a lightweight design mockup included in the repository. Run the app locally for the live, interactive dashboard.

## Features

- **Overview:** payroll totals, active headcount, pending payments, expense breakdown and recent activity.
- **Employees:** searchable directory with a Redux-powered “Mark paid” action.
- **Expenses:** searchable claims list with a Redux-powered approval action.
- **Reports:** export payroll and expense records as a CSV file; the dashboard breakdown is calculated from recorded expense categories.
- **Payroll demo action:** mark all pending records paid in one operation. This changes dashboard records only; it does not transfer money.
- **Routing:** React Router routes are loaded with `React.lazy` and `Suspense`.
- **Accessibility:** semantic landmarks, skip link, labeled search inputs, table captions, visible keyboard focus, status text (not color alone), and reduced-motion support.
- **Tests:** Jest + React Testing Library tests for reducers and a user-facing employee workflow.

## Tech stack

React 18 · TypeScript 5 · Vite · Tailwind CSS 3 · Redux Toolkit · React Router 6 · Jest · React Testing Library

## Getting started

Requires Node.js 18+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Backend setup

The Express + PostgreSQL API is located in [`backend/`](./backend).

1. Create a PostgreSQL database in pgAdmin, for example `payday`.
2. Copy `backend/.env.example` to `backend/.env` and set the database credentials.
3. Install and start the API:

```bash
npm install
npm --prefix backend install
npm run dev:api
```

4. In a second terminal, start the frontend:

```bash
npm run dev
```

The API is available at `http://localhost:3001` and creates/seeds the required tables on startup.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Type-check and create a production build |
| `npm run preview` | Preview the production build |
| `npm test` | Run Jest tests |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage |

## Project structure

```text
src/
  app/                 Redux store and typed hooks
  components/          Sidebar, top bar, stat card, status pill
  features/
    payroll/           Payroll slice + reducer tests
    expenses/          Expenses slice + reducer tests
  pages/               Overview, Employees, Expenses + page tests
  test/                Jest setup
  App.tsx               Lazy routes and application shell
  index.css             Tailwind layers and dashboard styles
  main.tsx              React entry point
```

## Accessibility checks

- Use `Tab` / `Shift+Tab` to move through navigation, search, and actions.
- Press `Enter` or `Space` to activate focused links and buttons.
- Use the “Skip to main content” link to bypass navigation.
- Search controls have explicit accessible names; tables have captions.
- Focus indicators remain visible and motion is reduced when requested by the OS.

## Screenshots

`public/dashboard-preview.svg` is the README preview. To capture real app screenshots, run the app and save browser captures (for example, Overview, Employees, and Expenses) into `public/`, then update the image links above.

## Notes

This is a portfolio/demo project. The frontend reads and writes dashboard records through the Express API, which persists them in PostgreSQL. Amounts are illustrative USD values; the payroll actions update record status only and are not connected to a payroll provider or payment processor.

Set `VITE_API_URL` when the API is hosted somewhere other than `http://localhost:3001`.
