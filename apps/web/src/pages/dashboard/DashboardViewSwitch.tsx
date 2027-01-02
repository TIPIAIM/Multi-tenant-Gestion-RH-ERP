import { Activity, FileBarChart2, LayoutDashboard, Target } from "lucide-react";
import "./dashboard-performance.css";

export type DashboardView = "performance" | "kpi" | "periodic" | "general";
export default function DashboardViewSwitch({ activeView, allowKpi, allowReports, onChange }: {
  activeView: DashboardView; allowKpi: boolean; allowReports: boolean; onChange: (view: DashboardView) => void;
}) {
  return <nav className="dashboard-view-switch" aria-label="Vues du tableau de bord">
    <button type="button" aria-pressed={activeView === "performance"} onClick={() => onChange("performance")}><Activity size={17} aria-hidden="true"/><span>Performances</span></button>
    {allowKpi && <button type="button" aria-pressed={activeView === "kpi"} onClick={() => onChange("kpi")}><Target size={17} aria-hidden="true"/><span>Suivi des KPI</span></button>}
    {allowReports && <button type="button" aria-pressed={activeView === "periodic"} onClick={() => onChange("periodic")}><FileBarChart2 size={17} aria-hidden="true"/><span>Rapports périodiques</span></button>}
    <button type="button" aria-pressed={activeView === "general"} onClick={() => onChange("general")}><LayoutDashboard size={17} aria-hidden="true"/><span>Vue générale</span></button>
  </nav>;
}