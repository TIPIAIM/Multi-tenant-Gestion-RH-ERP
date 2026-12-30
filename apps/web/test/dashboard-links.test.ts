import test from "node:test";
import assert from "node:assert/strict";
import { dashboardDateRange, dashboardFilter, dashboardLink, dashboardMonth, dashboardYear, isDashboardLink } from "../src/features/dashboard/dashboard-links";
import { attendanceDistribution, periodRange, taskDistribution } from "../src/features/dashboard/dashboard.utils";

test("dashboard routes preserve only opted-in, allowlisted filters",()=>{
  assert.equal(dashboardLink("/tasks",{status:"BLOCKED"}),"/tasks?dash=1&status=BLOCKED");
  assert.equal(dashboardFilter("status",["BLOCKED","TODO"],"?dash=1&status=BLOCKED"),"BLOCKED");
  assert.equal(dashboardFilter("status",["BLOCKED","TODO"],"?status=BLOCKED"),"");
  assert.equal(dashboardFilter("status",["BLOCKED","TODO"],"?dash=1&status=unknown"),"");
  assert.equal(isDashboardLink("?dash=1"),true);
  assert.equal(isDashboardLink("?dash=0"),false);
});
test("date drill-down validates day, order and bounded range",()=>{
  assert.deepEqual(dashboardDateRange("?dash=1&from=2026-12-01&to=2026-12-30"),{dateFrom:"2026-12-01",dateTo:"2026-12-30"});
  assert.equal(dashboardDateRange("?dash=1&from=2026-02-30&to=2026-03-01"),undefined);
  assert.equal(dashboardDateRange("?dash=1&from=2026-12-30&to=2026-12-01"),undefined);
  assert.equal(dashboardDateRange("?dash=1&from=2026-01-01&to=2026-12-31"),undefined);
  assert.equal(dashboardMonth("?dash=1&period=2026-12"),"2026-12");
  assert.equal(dashboardMonth("?dash=1&period=2026-13"),undefined);
  assert.equal(dashboardYear("?dash=1&year=2026"),"2026");
  assert.equal(dashboardYear("?dash=1&year=invalid"),"");
});
test("attendance excludes late arrivals from on-time counts",()=>{
  const values=attendanceDistribution({dateFrom:"2026-12-01",dateTo:"2026-12-30",total:12,present:8,late:2,absent:1,onLeave:1,remote:1,businessTrip:1,excused:0,pendingCheckOut:0,workedMinutes:0,overtimeMinutes:0,lateMinutes:0});
  assert.deepEqual(values,[6,2,1,1,1,1,0]);
  assert.equal(values.reduce((a,b)=>a+b,0),12);
  assert.deepEqual(periodRange("7d","2026-12-30"),{dateFrom:"2026-12-24",dateTo:"2026-12-30"});
});
test("task distribution retains cancellations and does not count overlapping alerts",()=>{
  assert.deepEqual(taskDistribution({total:10,todo:2,inProgress:3,blocked:1,completed:3,overdue:2,dueSoon:1}),[2,3,1,3,1]);
});
