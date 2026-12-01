/**
 * The pay-by date on a Washington pay or vacate notice, counted from the day it is served.
 *
 * The bot's templates keep a blank "You must pay, or in the alternative vacate, by ____ (date)" line, because the
 * service date is not known when the notice is made. These dates go in the Slack message, so whoever serves the
 * notice can write the right one on the line.
 *
 * Rules (the same as the public POV app's database function pay_or_vacate_pay_by_date, migration 0066):
 *   - RCW 1.12.040: the service day is not counted, and a last day on a Saturday, Sunday or legal holiday moves to
 *     the next day that is none of those.
 *   - RCW 59.12.030(3), as amended by HB 1003 (effective July 27, 2025): five more days when the notice is mailed
 *     (left with someone and mailed, or posted and mailed). HB 2664 (June 11, 2026) allows first-class mail alone,
 *     which gets the same five days.
 *   - Holidays: RCW 1.16.050, the same list as the public app's wa_legal_holidays (migration 0055). A holiday on a
 *     Sunday is observed the Monday after; on a Saturday, the Friday before.
 *
 * Dates are plain "YYYY-MM-DD" strings handled in UTC, so the server's time zone never shifts a day.
 */

export type ServiceMethod = "personal" | "substituted" | "post_and_mail" | "mail";

export const SERVICE_METHODS: ReadonlyArray<{ method: ServiceMethod; label: string; mailed: boolean }> = [
  { method: "personal", label: "Handed to each tenant in person", mailed: false },
  { method: "substituted", label: "Left with someone at the unit, and mailed", mailed: true },
  { method: "post_and_mail", label: "Posted on the door, and mailed", mailed: true },
  { method: "mail", label: "First-class mail only", mailed: true },
];

const DAY_MS = 86_400_000;

function toDate(iso: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error(`Not a date: ${iso}`);
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) throw new Error(`Not a date: ${iso}`);
  return d;
}

const toIso = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * DAY_MS);
const utc = (y: number, m: number, day: number): Date => new Date(Date.UTC(y, m - 1, day));

/** The first given weekday (0 = Sunday … 6 = Saturday) on or after a date. */
function firstWeekdayOnOrAfter(d: Date, weekday: number): Date {
  return addDays(d, (weekday - d.getUTCDay() + 7) % 7);
}

/** Washington's legal holidays for a year, with their observed days. */
export function waLegalHolidays(year: number): Set<string> {
  const thanksgiving = addDays(firstWeekdayOnOrAfter(utc(year, 11, 1), 4), 21);
  const may31 = utc(year, 5, 31);
  const fixed = [
    utc(year, 1, 1), // New Year's Day
    addDays(firstWeekdayOnOrAfter(utc(year, 1, 1), 1), 14), // Martin Luther King Jr. Day
    addDays(firstWeekdayOnOrAfter(utc(year, 2, 1), 1), 14), // Presidents' Day
    addDays(may31, -((may31.getUTCDay() + 6) % 7)), // Memorial Day
    utc(year, 6, 19), // Juneteenth
    utc(year, 7, 4), // Independence Day
    firstWeekdayOnOrAfter(utc(year, 9, 1), 1), // Labor Day
    utc(year, 11, 11), // Veterans' Day
    thanksgiving, // Thanksgiving
    addDays(thanksgiving, 1), // Native American Heritage Day
    utc(year, 12, 25), // Christmas Day
  ];
  const days = new Set<string>();
  for (const d of fixed) {
    days.add(toIso(d));
    if (d.getUTCDay() === 0) days.add(toIso(addDays(d, 1)));
    if (d.getUTCDay() === 6) days.add(toIso(addDays(d, -1)));
  }
  return days;
}

export function isWaLegalHoliday(iso: string): boolean {
  const year = toDate(iso).getUTCFullYear();
  // The next year too: New Year's Day on a Saturday is observed on December 31.
  return waLegalHolidays(year).has(iso) || waLegalHolidays(year + 1).has(iso);
}

/** The date to write on the notice's pay-by line. */
export function payByDate(serviceDate: string, method: ServiceMethod, noticeDays: number): string {
  if (!Number.isInteger(noticeDays) || noticeDays < 1) throw new Error(`Notice days must be a whole number: ${noticeDays}`);
  const mailed = SERVICE_METHODS.find((m) => m.method === method)?.mailed;
  if (mailed === undefined) throw new Error(`Unknown way of serving: ${method}`);
  let day = addDays(toDate(serviceDate), noticeDays + (mailed ? 5 : 0));
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6 || isWaLegalHoliday(toIso(day))) day = addDays(day, 1);
  return toIso(day);
}

/** "December 21, 2026" */
export function formatLongDate(iso: string): string {
  return toDate(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}

/** Today in Washington, as YYYY-MM-DD. */
export function todayInWashington(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
}

/**
 * The Slack text listing the pay-by date for each way of serving, if the notice is served on the given day.
 * Handing it over in person and mailing it give different dates, so both are shown.
 */
export function payByDatesText(serviceDate: string, noticeDays: number): string {
  const inPerson = formatLongDate(payByDate(serviceDate, "personal", noticeDays));
  const mailed = formatLongDate(payByDate(serviceDate, "post_and_mail", noticeDays));
  return (
    `:calendar: *Pay-by date to write on the notice if it is served ${formatLongDate(serviceDate)}:*\n` +
    `• Handed to each tenant in person: *${inPerson}*\n` +
    `• Left with someone, posted on the door, or mailed (5 extra days): *${mailed}*\n` +
    `_Served on another day? The date moves with it. Weekends and holidays are skipped._`
  );
}
