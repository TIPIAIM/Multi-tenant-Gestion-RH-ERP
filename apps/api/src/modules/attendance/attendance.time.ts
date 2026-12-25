export const ATTENDANCE_TIMEZONE = "Africa/Conakry";

export function isAttendanceTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("fr", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** Valeurs historiques pour les pointages créés avant la configuration publiée. */
export const defaultAttendanceSchedule = {
  startMinutes: 8 * 60 + 30,
  endMinutes: 17 * 60 + 30,
  graceMinutes: 5,
} as const;

function getZonedParts(
  date: Date,
  timezone = ATTENDANCE_TIMEZONE,
): Record<string, string> {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  return formatter.formatToParts(date).reduce<
    Record<string, string>
  >((result, part) => {
    if (part.type !== "literal") {
      result[part.type] = part.value;
    }

    return result;
  }, {});
}

export function getAttendanceDateKey(
  date = new Date(),
  timezone = ATTENDANCE_TIMEZONE,
): string {
  const parts = getZonedParts(date, timezone);

  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function getTimeInAttendanceTimezone(
  date: Date,
  timezone = ATTENDANCE_TIMEZONE,
): number {
  const parts = getZonedParts(date, timezone);

  const hour = Number(parts.hour ?? "0");
  const minute = Number(parts.minute ?? "0");

  return hour * 60 + minute;
}

export function getCurrentMonthRange(timezone = ATTENDANCE_TIMEZONE): {
  dateFrom: string;
  dateTo: string;
} {
  const today = getAttendanceDateKey(new Date(), timezone);
  const [yearPart, monthPart] = today.split("-");

  const year = Number(yearPart);
  const month = Number(monthPart);

  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    throw new Error("La date courante de pointage est invalide.");
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return {
    dateFrom: `${year}-${String(month).padStart(2, "0")}-01`,
    dateTo: `${year}-${String(month).padStart(2, "0")}-${String(
      lastDay,
    ).padStart(2, "0")}`,
  };
}

export function calculateAttendanceMetrics(input: {
  checkInAt?: Date;
  checkOutAt?: Date;

  scheduleStartMinutes?: number;
  scheduleEndMinutes?: number;
  graceMinutes?: number;
  timezone?: string;
  earlyDepartureToleranceMinutes?: number;
  overtimeEnabled?: boolean;
  overtimeThresholdMinutes?: number;
}): {
  lateMinutes: number;
  workedMinutes: number;
  overtimeMinutes: number;
  earlyDepartureMinutes: number;
} {
  const scheduleStartMinutes =
    input.scheduleStartMinutes ??
    defaultAttendanceSchedule.startMinutes;

  const scheduleEndMinutes =
    input.scheduleEndMinutes ??
    defaultAttendanceSchedule.endMinutes;

  const graceMinutes =
    input.graceMinutes ??
    defaultAttendanceSchedule.graceMinutes;

  const checkInMinutes = input.checkInAt
    ? getTimeInAttendanceTimezone(input.checkInAt, input.timezone)
    : undefined;

  let checkOutMinutes = input.checkOutAt
    ? getTimeInAttendanceTimezone(input.checkOutAt, input.timezone)
    : undefined;

  if (
    checkInMinutes !== undefined &&
    checkOutMinutes !== undefined &&
    checkOutMinutes < checkInMinutes
  ) {
    checkOutMinutes += 24 * 60;
  }

  const normalizedScheduleEnd =
    scheduleEndMinutes < scheduleStartMinutes
      ? scheduleEndMinutes + 24 * 60
      : scheduleEndMinutes;

  const lateMinutes =
    checkInMinutes !== undefined
      ? Math.max(
          0,
          checkInMinutes -
            scheduleStartMinutes -
            graceMinutes,
        )
      : 0;

  const workedMinutes =
    input.checkInAt && input.checkOutAt
      ? Math.max(
          0,
          Math.floor(
            (input.checkOutAt.getTime() -
              input.checkInAt.getTime()) /
              60_000,
          ),
        )
      : 0;

  const overtimeMinutes =
    checkOutMinutes !== undefined && input.overtimeEnabled !== false
      ? Math.max(
          0,
          checkOutMinutes - normalizedScheduleEnd - (input.overtimeThresholdMinutes ?? 0),
        )
      : 0;

  const earlyDepartureMinutes =
    checkOutMinutes !== undefined
      ? Math.max(
          0,
          normalizedScheduleEnd - checkOutMinutes - (input.earlyDepartureToleranceMinutes ?? 0),
        )
      : 0;

  return {
    lateMinutes,
    workedMinutes,
    overtimeMinutes,
    earlyDepartureMinutes,
  };
}
