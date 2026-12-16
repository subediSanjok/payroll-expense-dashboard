import { createContext, useContext, useState, type ReactNode } from "react";

type ReportingPeriod = "all" | `${number}-${number}`;
type ReportingPeriodContextValue = {
  period: ReportingPeriod;
  setPeriod: (period: ReportingPeriod) => void;
};

const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}` as ReportingPeriod;
};

const ReportingPeriodContext = createContext<ReportingPeriodContextValue>({
  period: currentMonth(),
  setPeriod: () => undefined
});

export function ReportingPeriodProvider({ children }: { children: ReactNode }) {
  const [period, updatePeriod] = useState<ReportingPeriod>(() => {
    const saved = window.localStorage.getItem("payday-reporting-period");
    return saved === "all" || /^\d{4}-\d{2}$/.test(saved ?? "") ? saved as ReportingPeriod : currentMonth();
  });

  function setPeriod(nextPeriod: ReportingPeriod) {
    window.localStorage.setItem("payday-reporting-period", nextPeriod);
    updatePeriod(nextPeriod);
  }

  return (
    <ReportingPeriodContext.Provider value={{ period, setPeriod }}>
      {children}
    </ReportingPeriodContext.Provider>
  );
}

export function useReportingPeriod() {
  return useContext(ReportingPeriodContext);
}

export type { ReportingPeriod };
