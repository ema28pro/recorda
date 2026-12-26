import { HttpError } from "./http.js";
import { normalizeReminder, normalizeTask } from "./reminders.js";

const LIMIT = 2000;

function mapReminder(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    notes: row.notes || "",
    kind: row.kind,
    startsAt: row.starts_at,
    onDate: row.on_date,
    weekYear: row.week_year,
    weekNumber: row.week_number,
    done: Boolean(row.done),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    notes: row.notes || "",
    done: Boolean(row.done),
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function reminderInputFromRow(row) {
  return {
    title: row.title,
    notes: row.notes,
    done: row.done,
    kind: row.kind,
    at: row.startsAt,
    date: row.onDate,
    week: row.weekYear ? `${row.weekYear}-W${String(row.weekNumber).padStart(2, "0")}` : undefined,
  };
}

async function assertRoom(db, table) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first();
  if (row && row.n >= LIMIT) throw new HttpError(400, `Llegaste al límite de ${LIMIT}. Borra alguno antes de crear otro.`);
}

export async function listReminders(db) {
  const { results } = await db.prepare(`SELECT * FROM reminders ORDER BY created_at DESC LIMIT ${LIMIT}`).all();
  return results.map(mapReminder);
}

export async function getReminder(db, id) {
  const row = await db.prepare("SELECT * FROM reminders WHERE id = ?").bind(id).first();
  return mapReminder(row);
}

export async function createReminder(db, input, tz) {
  await assertRoom(db, "reminders");
  const fields = normalizeReminder(input, tz);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare(`
    INSERT INTO reminders (id, title, notes, kind, starts_at, on_date, week_year, week_number, done, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id,
    fields.title,
    fields.notes,
    fields.kind,
    fields.startsAt,
    fields.onDate,
    fields.weekYear,
    fields.weekNumber,
    fields.done ? 1 : 0,
    now,
    now,
  ).run();
  return getReminder(db, id);
}

export async function updateReminder(db, id, patch, tz) {
  const current = await getReminder(db, id);
  if (!current) throw new HttpError(404, "No encuentro ese recordatorio.");
  const scheduleKeys = ["kind", "at", "date", "time", "week", "weekYear", "weekNumber"];
  const touchesSchedule = scheduleKeys.some((key) => patch[key] != null && patch[key] !== "");
  let fields;
  if (!touchesSchedule) {
    fields = {
      title: patch.title != null ? normalizeReminder({ ...reminderInputFromRow(current), title: patch.title }, tz).title : current.title,
      notes: patch.notes != null ? normalizeTask({ title: current.title, notes: patch.notes }).notes : current.notes,
      done: patch.done != null ? Boolean(patch.done) : current.done,
      kind: current.kind,
      startsAt: current.startsAt,
      onDate: current.onDate,
      weekYear: current.weekYear,
      weekNumber: current.weekNumber,
    };
    if (patch.title != null) fields.title = normalizeReminder({ ...reminderInputFromRow(current), title: patch.title, kind: current.kind, at: current.startsAt, date: current.onDate }, tz).title;
  } else {
    const merged = {
      ...reminderInputFromRow(current),
      ...patch,
      timezone: patch.timezone,
    };
    if ((patch.kind || current.kind) === "datetime" && patch.at == null && patch.time == null && patch.date == null && current.startsAt) {
      merged.at = current.startsAt;
    }
    fields = normalizeReminder(merged, tz);
  }
  const now = new Date().toISOString();
  await db.prepare(`
    UPDATE reminders
    SET title = ?, notes = ?, kind = ?, starts_at = ?, on_date = ?, week_year = ?, week_number = ?, done = ?, updated_at = ?
    WHERE id = ?
  `).bind(
    fields.title,
    fields.notes,
    fields.kind,
    fields.startsAt,
    fields.onDate,
    fields.weekYear,
    fields.weekNumber,
    fields.done ? 1 : 0,
    now,
    id,
  ).run();
  return getReminder(db, id);
}

export async function deleteReminder(db, id) {
  const result = await db.prepare("DELETE FROM reminders WHERE id = ?").bind(id).run();
  if (!result.meta?.changes) throw new HttpError(404, "No encuentro ese recordatorio.");
}

export async function listTasks(db) {
  const { results } = await db.prepare("SELECT * FROM tasks ORDER BY done ASC, position ASC, created_at ASC LIMIT 1000").all();
  return results.map(mapTask);
}

export async function getTask(db, id) {
  const row = await db.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first();
  return mapTask(row);
}

export async function createTask(db, input) {
  await assertRoom(db, "tasks");
  const fields = normalizeTask(input);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const row = await db.prepare("SELECT MIN(position) AS min FROM tasks").first();
  const position = (row?.min ?? 0) - 1;
  await db.prepare(`
    INSERT INTO tasks (id, title, notes, done, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(id, fields.title, fields.notes, fields.done ? 1 : 0, position, now, now).run();
  return getTask(db, id);
}

export async function updateTask(db, id, patch) {
  const current = await getTask(db, id);
  if (!current) throw new HttpError(404, "No encuentro esa tarea.");
  const fields = normalizeTask({
    title: patch.title != null ? patch.title : current.title,
    notes: patch.notes != null ? patch.notes : current.notes,
    done: patch.done != null ? patch.done : current.done,
  });
  const now = new Date().toISOString();
  await db.prepare("UPDATE tasks SET title = ?, notes = ?, done = ?, updated_at = ? WHERE id = ?")
    .bind(fields.title, fields.notes, fields.done ? 1 : 0, now, id)
    .run();
  return getTask(db, id);
}

export async function deleteTask(db, id) {
  const result = await db.prepare("DELETE FROM tasks WHERE id = ?").bind(id).run();
  if (!result.meta?.changes) throw new HttpError(404, "No encuentro esa tarea.");
}
