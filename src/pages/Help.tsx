import { ArrowRight, CircleHelp } from "lucide-react";
import { Link } from "react-router-dom";
import PageHeader from "../components/PageHeader";

const helpItems = [
  {
    question: "How do I add or update an employee?",
    answer: "Open Employees, choose Add employee, or use the edit action beside an existing record."
  },
  {
    question: "Does payroll approval transfer money?",
    answer: "No. Payroll periods create calculation snapshots and record reviewer decisions only. The application does not send bank instructions or move money."
  },
  {
    question: "Does the application calculate local tax rules?",
    answer: "No. It does not provide jurisdictional tax or statutory formulas. Configure and verify local rules with qualified professionals; reviewer names and source dates are self-reported."
  },
  {
    question: "How do I review an expense?",
    answer: "Open Expenses to add or edit a claim, then approve a pending item from its row."
  },
  {
    question: "Where do I change the reporting period?",
    answer: "Use the period selector in the top bar or choose a default period in Settings."
  }
];

export default function Help() {
  return (
    <div className="page-content">
      <PageHeader
        eyebrow="SUPPORT"
        title="Help center"
        description="Quick guidance for common payroll and expense tasks."
      />
      <section className="help-card panel">
        <div className="help-intro">
          <span className="settings-icon"><CircleHelp size={20} /></span>
          <div>
            <h3>Frequently asked questions</h3>
            <p>Find your way around the Payday workspace.</p>
          </div>
        </div>
        <div className="faq-list">
          {helpItems.map(item => (
            <article className="faq-item" key={item.question}>
              <h4>{item.question}</h4>
              <p>{item.answer}</p>
            </article>
          ))}
        </div>
        <div className="help-links">
          <Link to="/employees">Go to employees <ArrowRight size={15} /></Link>
          <Link to="/compensation">Manage compensation <ArrowRight size={15} /></Link>
          <Link to="/payroll">Open payroll periods <ArrowRight size={15} /></Link>
          <Link to="/expenses">Go to expenses <ArrowRight size={15} /></Link>
          <Link to="/settings">Open settings <ArrowRight size={15} /></Link>
        </div>
      </section>
    </div>
  );
}
