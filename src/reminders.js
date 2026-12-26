import {
  addDays,
  cap,
  civilOfInstant,
  civilToday,
  currentIsoWeek,
  formatCivil,
  formatWeek,
  isValidDate,
  isValidTime,
  isValidTimeZone,
  isoWeek,
  isoWeekStart,
  parseWeek,
  timeOfInstant,
  weekRangeLabel,
  zonedLocalToUtcIso,
} from "../public/dates.js";
import { HttpError } from "./http.js";

export function pickTimezone(requested, env) {
  if (isValidTimeZone(requested)) return requested;
  if (isValidTimeZone(env?.APP_TIMEZONE)) return env.APP_TIMEZONE;
  return "America/Mexico_City";
}

export function cleanTitle(value) {
  if (typeof value !== "string") throw new HttpError(400, "Hace falta el título.");
  const title = value.trim();
  if (!title) throw new HttpError(400, "Hace falta el título.");
  if (title.length > 200) throw new HttpError(400, "El título puede tener hasta 200 caracteres.");
  return title;
}

export function cleanNotes(value) {
  if (value == null) return "";
  if (typeof value !== "string") throw new HttpError(400, "Las notas tienen que ser texto.");
  const notes = value.trim();
  if (notes.length > 2000) throw new HttpError(400, "Las notas pueden tener hasta 2000 caracteres.");
  return notes;
}

function parseAt(value, tz) {
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(value)) {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      throw new HttpError(400, "La fecha y hora no se entienden. Ejemplo: 2026-12-24T15:30:00-06:00");
    }
    return new Date(ms).toISOString();
  }
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(value);
  if (!match || !isValidDate(match[1]) || !isValidTime(match[2])) {
    throw new HttpError(400, "La fecha y hora no se entienden. Incluye la zona, o manda date y time por separado.");
  }
  return zonedLocalToUtcIso(match[1], match[2], tz);
}

function resolveWeek(input, tz) {
  if (typeof input.week === "string" && input.week.trim()) {
    const parsed = parseWeek(input.week);
    if (!parsed) throw new HttpError(400, "La semana no es válida. Usa AAAA-Wss, por ejemplo 2026-W52.");
    return parsed;
  }
  if (input.weekYear != null || input.weekNumber != null) {
    const year = Number(input.weekYear);
    const week = Number(input.weekNumber);
    const parsed = parseWeek(formatWeek(year, week));
    if (!parsed) throw new HttpError(400, "Esa semana no existe.");
    return parsed;
  }
  return currentIsoWeek(tz);
}

export function normalizeReminder(input, timezone) {
  const tz = isValidTimeZone(input.timezone) ? input.timezone : timezone;
  if (!isValidTimeZone(tz)) throw new HttpError(400, "Zona horaria no válida.");
  const title = cleanTitle(input.title);
  const notes = cleanNotes(input.notes);
  const done = Boolean(input.done);
  const kind = input.kind;
  if (!["datetime", "date", "week"].includes(kind)) {
    throw new HttpError(400, "El tipo tiene que ser datetime (día y hora), date (solo día) o week (semana sin día).");
  }

  if (kind === "datetime") {
    let startsAt;
    if (typeof input.at === "string" && input.at.trim()) {
      startsAt = parseAt(input.at.trim(), tz);
    } else {
      const date = input.date || civilToday(tz);
      if (!input.time) throw new HttpError(400, "Para un recordatorio con hora hace falta la hora, por ejemplo 15:30.");
      if (!isValidDate(date)) throw new HttpError(400, "La fecha no es válida. Usa AAAA-MM-DD.");
      if (!isValidTime(input.time)) throw new HttpError(400, "La hora no es válida. Usa HH:MM en 24 horas.");
      startsAt = zonedLocalToUtcIso(date, input.time, tz);
    }
    return { title, notes, done, kind, startsAt, onDate: null, weekYear: null, weekNumber: null };
  }

  if (kind === "date") {
    const date = input.date || civilToday(tz);
    if (!isValidDate(date)) throw new HttpError(400, "La fecha no es válida. Usa AAAA-MM-DD.");
    return { title, notes, done, kind, startsAt: null, onDate: date, weekYear: null, weekNumber: null };
  }

  const week = resolveWeek(input, tz);
  return { title, notes, done, kind, startsAt: null, onDate: null, weekYear: week.year, weekNumber: week.week };
}

export function normalizeTask(input) {
  return {
    title: cleanTitle(input.title),
    notes: cleanNotes(input.notes),
    done: Boolean(input.done),
  };
}

export function reminderOnCivilDate(row, ymd, tz) {
  if (row.kind === "date") return row.onDate === ymd;
  if (row.kind === "datetime" && row.startsAt) return civilOfInstant(row.startsAt, tz) === ymd;
  return false;
}

export function reminderInWeek(row, year, week, tz) {
  if (row.kind === "week") return row.weekYear === year && row.weekNumber === week;
  const start = isoWeekStart(year, week);
  const end = addDays(start, 6);
  const day = row.kind === "date" ? row.onDate : row.startsAt ? civilOfInstant(row.startsAt, tz) : null;
  return Boolean(day && day >= start && day <= end);
}

export function filterReminders(rows, scope, tz, now = new Date()) {
  const today = civilOfInstant(now.toISOString(), tz);
  const week = isoWeek(today);
  if (scope === "today") {
    return rows.filter((row) => reminderOnCivilDate(row, today, tz) || (row.kind === "week" && row.weekYear === week.year && row.weekNumber === week.week));
  }
  if (scope === "week") return rows.filter((row) => reminderInWeek(row, week.year, week.week, tz));
  if (scope === "upcoming") {
    const weekKey = week.year * 100 + week.week;
    return rows.filter((row) => {
      if (row.done) return false;
      if (row.kind === "week") return row.weekYear * 100 + row.weekNumber >= weekKey;
      const day = row.kind === "date" ? row.onDate : row.startsAt ? civilOfInstant(row.startsAt, tz) : null;
      return Boolean(day && day >= today);
    });
  }
  if (scope === "all" || !scope) return rows;
  throw new HttpError(400, "scope tiene que ser today, week, upcoming o all.");
}

export function describeReminder(row, tz) {
  if (row.kind === "datetime" && row.startsAt) {
    const day = formatCivil(civilOfInstant(row.startsAt, tz), { weekday: true });
    return `${row.title} — ${day} a las ${timeOfInstant(row.startsAt, tz)}`;
  }
  if (row.kind === "date" && row.onDate) {
    return `${row.title} — ${formatCivil(row.onDate, { weekday: true })}, todo el día`;
  }
  if (row.kind === "week" && row.weekYear && row.weekNumber) {
    return `${row.title} — ${weekRangeLabel(row.weekYear, row.weekNumber)}, sin día fijo`;
  }
  return row.title;
}

export function briefText({ reminders, tasks, tz, now = new Date() }) {
  const today = civilOfInstant(now.toISOString(), tz);
  const week = isoWeek(today);
  const pending = reminders.filter((row) => !row.done);
  const timed = pending
    .filter((row) => reminderOnCivilDate(row, today, tz) && row.kind === "datetime")
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const allday = pending.filter((row) => row.kind === "date" && row.onDate === today);
  const weekOnly = pending.filter((row) => row.kind === "week" && row.weekYear === week.year && row.weekNumber === week.week);
  const overdue = pending.filter((row) => {
    if (row.kind === "week") return row.weekYear * 100 + row.weekNumber < week.year * 100 + week.week;
    return (row.kind === "date" ? row.onDate : civilOfInstant(row.startsAt, tz)) < today;
  });
  const openTasks = tasks.filter((task) => !task.done);
  const block = (items, render) => (items.length ? items.map(render).join("\n") : "- Nada");
  return [
    cap(formatCivil(today, { weekday: true })),
    "",
    "Atrasados",
    block(overdue, (row) => `- ${describeReminder(row, tz)}`),
    "",
    "Con hora",
    block(timed, (row) => `- ${timeOfInstant(row.startsAt, tz)} ${row.title}`),
    "",
    "Solo el día",
    block(allday, (row) => `- ${row.title}`),
    "",
    "Esta semana, sin día fijo",
    block(weekOnly, (row) => `- ${row.title}`),
    "",
    "Tareas generales",
    block(openTasks, (task) => `- ${task.title}`),
  ].join("\n");
}
