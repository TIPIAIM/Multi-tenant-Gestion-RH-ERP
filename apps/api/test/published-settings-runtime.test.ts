import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateAttendanceMetrics, getAttendanceDateKey } from "../src/modules/attendance/attendance.time.js";
import { calculateWorkingDays } from "../src/modules/leaves/leave.time.js";

test("attendance uses the stored timezone, schedule, and tolerances", () => {
  assert.equal(getAttendanceDateKey(new Date("2026-12-24T23:30:00Z"), "Europe/Paris"), "2026-12-25");
  const shift = {
    checkInAt: new Date("2026-12-24T08:07:00Z"),
    checkOutAt: new Date("2026-12-24T16:55:00Z"),
    timezone: "Europe/Paris",
    scheduleStartMinutes: 9 * 60,
    scheduleEndMinutes: 18 * 60,
    graceMinutes: 5,
    earlyDepartureToleranceMinutes: 5,
  };
  assert.equal(calculateAttendanceMetrics(shift).lateMinutes, 2);
  assert.equal(calculateAttendanceMetrics(shift).earlyDepartureMinutes, 0);
  const extra = { ...shift, checkOutAt: new Date("2026-12-24T17:30:00Z") };
  assert.equal(calculateAttendanceMetrics({ ...extra, overtimeThresholdMinutes: 15 }).overtimeMinutes, 15);
  assert.equal(calculateAttendanceMetrics({ ...extra, overtimeEnabled: false }).overtimeMinutes, 0);
});

test("leave counts published working days and recurring holidays", () => {
  const range = {
    startDate: "2026-12-24", endDate: "2026-12-27",
    workingDays: [4, 5, 6],
    holidays: [{ date: "2025-12-25", recurring: true }],
  };
  assert.equal(calculateWorkingDays(range), 2);
  assert.equal(calculateWorkingDays({ ...range, countHolidays: true }), 3);
  assert.equal(calculateWorkingDays({ ...range, countWeekends: true, countHolidays: true }), 4);
});
