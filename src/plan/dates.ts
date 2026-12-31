/** Local calendar-date helpers. Avoid 7*86400000 so DST weeks stay correct. */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDay(day: string): Date | null {
  const match = DAY_RE.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  if (month < 1 || month > 12 || date < 1 || date > 31) return null;
  const local = new Date(year, month - 1, date);
  if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== date) return null;
  return local;
}

export function formatDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Monday 00:00 local of the week containing `date`. */
export function mondayOfWeek(date: Date): Date {
  const day = startOfLocalDay(date);
  const dow = day.getDay(); // 0 Sun … 6 Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + offset);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Whole local calendar days in [start, end). */
export function daysBetween(start: Date, end: Date): number {
  const a = startOfLocalDay(start);
  const b = startOfLocalDay(end);
  let n = 0;
  for (let cur = a; cur < b; cur = addDays(cur, 1)) n += 1;
  return n;
}

export function dayStartMs(day: string): number | null {
  const parsed = parseDay(day);
  return parsed ? parsed.getTime() : null;
}

/** Inclusive end-of-day instant (start of the next calendar day). */
export function dayEndExclusiveMs(day: string): number | null {
  const parsed = parseDay(day);
  if (!parsed) return null;
  return addDays(parsed, 1).getTime();
}

export function isDayString(value: unknown): value is string {
  return typeof value === "string" && parseDay(value) !== null;
}

/** True when `day` is strictly after today's local calendar date. */
export function isFutureDay(day: string, now = new Date()): boolean {
  const parsed = parseDay(day);
  if (!parsed) return false;
  return parsed.getTime() > startOfLocalDay(now).getTime();
}
