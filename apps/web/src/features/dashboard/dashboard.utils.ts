import type { TaskStats } from "../tasks/task.types";
import type { AttendanceStats } from "../attendance/attendance.types";
export type Period = "today" | "7d" | "30d" | "month";
export const periodLabels: Record<Period, string> = {
  today: "Aujourd’hui",
  "7d": "7 derniers jours",
  "30d": "30 derniers jours",
  month: "Ce mois-ci",
};
export function periodRange(period: Period, today: string) {
  const start = new Date(`${today}T00:00:00Z`);
  if (period === "7d") start.setUTCDate(start.getUTCDate() - 6);
  if (period === "30d") start.setUTCDate(start.getUTCDate() - 29);
  if (period === "month") start.setUTCDate(1);
  return { dateFrom: start.toISOString().slice(0, 10), dateTo: today };
}
export const palette = [
  "#046242",
  "#0b2536",
  "#e9b521",
  "#c25151",
  "#738693",
  "#639c90",
  "#b28c53",
  "#a6b2ba",
];
export const taskLabels: Record<string, string> = {
  TODO: "À faire",
  IN_PROGRESS: "En cours",
  BLOCKED: "Bloquées",
  COMPLETED: "Terminées",
  CANCELLED: "Annulées",
};
export function taskDistribution(s: TaskStats) {
  return [
    s.todo,
    s.inProgress,
    s.blocked,
    s.completed,
    Math.max(0, s.total - s.todo - s.inProgress - s.blocked - s.completed),
  ];
}
// The API includes LATE in present: subtract it to keep chart categories disjoint.
export function attendanceDistribution(s: AttendanceStats) {
  return [
    Math.max(0, s.present - s.late),
    s.late,
    s.absent,
    s.onLeave,
    s.remote,
    s.businessTrip,
    s.excused,
  ];
}
export function csvCell(value: unknown) {
  return `"${String(value ?? "")
    .replace(/^\s*[=+@\-]/, "'$&")
    .replace(/"/g, '""')}"`;
}
export function downloadSummary(rows: unknown[][]) {
  const blob = new Blob(
    ["\uFEFF", rows.map((row) => row.map(csvCell).join(";")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  try {
    link.href = url;
    link.download = `tableau-de-bord-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
