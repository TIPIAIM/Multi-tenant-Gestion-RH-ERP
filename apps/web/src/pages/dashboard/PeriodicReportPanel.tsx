import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, FileDown, FileSpreadsheet, RefreshCw, TriangleAlert } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { api } from "../../lib/api";
import { scopeLabels } from "../../features/dashboard/performance";
import { calendarDate, periodicLabels, reportPeriods, shiftPeriod, validReportAnchor, type PeriodicReport, type ReportPeriod } from "../../features/dashboard/periodic-report";
import { PeriodicReportContent } from "./PeriodicReportContent";
import "./periodic-report.css";

export default function PeriodicReportPanel({ accessKey }: { accessKey: string }) {
  const { user } = useAuth();
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [anchor, setAnchor] = useState(calendarDate);
  const [exporting, setExporting] = useState<"pdf" | "csv" | null>(null);
  const [exportError, setExportError] = useState("");
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => () => exportRequest.current?.abort(), [user?.id, user?.tenantId, user?.role, accessKey]);
  const valid = validReportAnchor(anchor);
  const query = useQuery({
    queryKey: ["dashboard-periodic-report", user?.tenantId, user?.id, user?.role, accessKey, period, anchor],
    queryFn: async ({ signal }) => (await api.get<{ success: true; data: PeriodicReport }>("/dashboard/periodic-report", { params: { period, anchor }, signal })).data.data,
    enabled: Boolean(user) && valid, staleTime: 0, refetchOnMount: "always", retry: false, refetchOnWindowFocus: true,
  });
  const data = valid && !query.isError ? query.data : undefined;
  const shift = (offset: -1 | 1) => { const next = shiftPeriod(anchor, period, offset); if (validReportAnchor(next)) setAnchor(next); };
  async function download(format: "pdf" | "csv") {
    if (!data || !data.configured || exporting) return;
    const request = new AbortController();
    exportRequest.current = request;
    setExporting(format); setExportError("");
    try {
      const response = await api.get<Blob>("/dashboard/periodic-report/export", { params: { period, anchor, format }, responseType: "blob", signal: request.signal, timeout: 45_000 });
      if (request.signal.aborted) return;
      if (!response.data.type.startsWith(format === "pdf" ? "application/pdf" : "text/csv")) throw new Error("Format inattendu");
      const url = window.URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url; link.download = "rapport-performances-" + period + "-" + data.period.start + "." + format;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch {
      if (!request.signal.aborted) setExportError("Le téléchargement du rapport a échoué. Veuillez réessayer.");
    } finally {
      if (exportRequest.current === request) { exportRequest.current = null; setExporting(null); }
    }
  }
  return <section className="performance-page periodic-report-page" aria-label="Rapports périodiques de performances">
    <header className="performance-page-head"><div><h2>Rapports périodiques</h2><div className="performance-meta">{data ? scopeLabels[data.scope] : "Votre périmètre autorisé"}</div></div>
      <button type="button" className="performance-icon-link performance-refresh" title="Actualiser" aria-label="Actualiser le rapport" disabled={!valid || query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={18} className={query.isFetching ? "db-spin" : ""}/></button>
    </header>
    <section className="performance-card report-controls" aria-label="Période et export">
      <div className="performance-segment report-period-switch" aria-label="Périodicité">{reportPeriods.map(value => <button type="button" key={value} aria-pressed={period === value} onClick={() => setPeriod(value)}>{periodicLabels[value]}</button>)}</div>
      <div className="report-toolbar">
        <div className="report-period-date"><button type="button" className="performance-icon-link" disabled={!valid || !validReportAnchor(shiftPeriod(anchor, period, -1))} onClick={() => shift(-1)} title="Période précédente" aria-label="Période précédente"><ChevronLeft size={19}/></button>
          <label><CalendarDays size={17} aria-hidden="true"/><input aria-label="Date de référence" type="date" value={anchor} min="2000-01-01" max="2200-12-31" onChange={event => setAnchor(event.target.value)}/></label>
          <button type="button" className="performance-icon-link" disabled={!valid || !validReportAnchor(shiftPeriod(anchor, period, 1))} onClick={() => shift(1)} title="Période suivante" aria-label="Période suivante"><ChevronRight size={19}/></button>
          <button type="button" className="performance-filter report-current" onClick={() => setAnchor(calendarDate())}>Aujourd'hui</button>
        </div>
        <div className="report-exports">
          <button type="button" className="performance-filter report-export-pdf" disabled={!data?.configured || !!exporting || query.isFetching} onClick={() => void download("pdf")}><FileDown size={17}/>{exporting === "pdf" ? "Export..." : "PDF"}</button>
          <button type="button" className="performance-filter" disabled={!data?.configured || !!exporting || query.isFetching} onClick={() => void download("csv")}><FileSpreadsheet size={17}/>{exporting === "csv" ? "Export..." : "Excel (CSV)"}</button>
        </div>
      </div>
      <small className="report-export-note">Les exports incluent tout votre périmètre autorisé pour la période choisie.</small>
      {exportError && <p className="performance-message" role="alert"><TriangleAlert size={16}/>{exportError}</p>}
    </section>
    {!valid ? <p className="performance-empty">Sélectionnez une date de référence valide.</p> : query.isPending ? <p className="performance-empty" role="status">Préparation du rapport…</p> : query.isError ? <p className="performance-message" role="alert"><TriangleAlert size={16}/> Impossible de générer ce rapport. Vérifiez vos droits ou réessayez.</p> : null}
    {data && <PeriodicReportContent key={data.period.kind + data.period.start} data={data}/>}
  </section>;
}
