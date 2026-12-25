// Civil dates stay YYYY-MM-DD strings. They are not instants, so they must
// not pass through a local Date (that shifts the day west of UTC). Safari
// still lacks Temporal, and a polyfill would need a build step and a looser
// CSP, so the arithmetic uses UTC calendar fields on purpose.

export function isValidTimeZone(tz) {
  if (typeof tz !== "string" || tz.length < 1 || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isValidDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTime(hm) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hm);
}

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function monthStart(ymd) {
  return `${ymd.slice(0, 7)}-01`;
}

export function addMonths(ymd, n) {
  const [y, m] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return dt.toISOString().slice(0, 10);
}

export function monthEnd(ymd) {
  const [y, m] = ymd.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ymd.slice(0, 7)}-${String(last).padStart(2, "0")}`;
}

export function isoWeekday(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDay() || 7;
}

export function isoWeek(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return { year: isoYear, week };
}

export function isoWeekStart(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
  return monday.toISOString().slice(0, 10);
}

export function isValidIsoWeek(year, week) {
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return false;
  const start = isoWeekStart(year, week);
  const back = isoWeek(start);
  return back.year === year && back.week === week;
}

export function formatWeek(year, week) {
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export function parseWeek(value) {
  const match = /^(\d{4})-W(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (!isValidIsoWeek(year, week)) return null;
  return { year, week };
}

export function civilOfInstant(iso, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function civilToday(timeZone, now = new Date()) {
  return civilOfInstant(now.toISOString(), timeZone);
}

export function currentIsoWeek(timeZone, now = new Date()) {
  return isoWeek(civilOfInstant(now.toISOString(), timeZone));
}

export function timeOfInstant(iso, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const hour = parts.find((part) => part.type === "hour").value.padStart(2, "0");
  const minute = parts.find((part) => part.type === "minute").value.padStart(2, "0");
  return `${hour === "24" ? "00" : hour}:${minute}`;
}

function tzOffsetMs(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  let hour = get("hour");
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  return asUtc - instant.getTime();
}

export function zonedLocalToUtcIso(ymd, hm, timeZone) {
  if (!isValidTimeZone(timeZone)) throw new Error("Zona horaria no válida.");
  const [y, mo, d] = ymd.split("-").map(Number);
  const [h, mi] = hm.split(":").map(Number);
  const asIfUtc = new Date(Date.UTC(y, mo - 1, d, h, mi, 0));
  const offset = tzOffsetMs(asIfUtc, timeZone);
  let utc = new Date(asIfUtc.getTime() - offset);
  const offset2 = tzOffsetMs(utc, timeZone);
  if (offset2 !== offset) utc = new Date(asIfUtc.getTime() - offset2);
  return utc.toISOString();
}

export function formatCivil(ymd, { weekday = false, year = true } = {}) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return new Intl.DateTimeFormat("es", {
    timeZone: "UTC",
    weekday: weekday ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: year ? "numeric" : undefined,
  }).format(dt);
}

export function formatMonth(ymd) {
  const [y, m] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1, 12));
  return new Intl.DateTimeFormat("es", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(dt);
}

export function weekRangeLabel(year, week) {
  const start = isoWeekStart(year, week);
  const end = addDays(start, 6);
  const sameMonth = start.slice(5, 7) === end.slice(5, 7);
  const startLabel = formatCivil(start, { year: false });
  const endLabel = sameMonth
    ? `${Number(end.slice(8))} de ${formatCivil(end, { year: true }).replace(/^\d+\s+de\s+/, "")}`
    : formatCivil(end, { year: true });
  return `Semana del ${startLabel} al ${endLabel}`;
}

export function cap(value) {
  if (!value) return value;
  return value.charAt(0).toLocaleUpperCase("es") + value.slice(1);
}
