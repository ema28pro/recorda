import { json, readJson, HttpError } from "./http.js";
import { tokensMatch } from "./auth.js";
import { listReminders, createReminder, updateReminder, listTasks, createTask, updateTask } from "./store.js";
import { pickTimezone, briefText, describeReminder, filterReminders } from "./reminders.js";
import { civilToday } from "../public/dates.js";

const VERSIONS = ["2025-06-18", "2025-03-26"];

const TOOLS = [
  {
    name: "list_reminders",
    description: "Lista recordatorios con su id. scope: today (por defecto), week, upcoming o all.",
    inputSchema: {
      type: "object",
      properties: { scope: { type: "string", enum: ["today", "week", "upcoming", "all"] } },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_reminder",
    description: "Crea un recordatorio. kind=datetime: día y hora (date + time). kind=date: solo el día (date). kind=week: una semana sin día fijo (week). Las horas son locales del usuario. Si no sabes qué día es hoy, llama antes a brief_today.",
    inputSchema: {
      type: "object",
      required: ["title", "kind"],
      properties: {
        title: { type: "string" },
        notes: { type: "string" },
        kind: { type: "string", enum: ["datetime", "date", "week"] },
        date: { type: "string", description: "AAAA-MM-DD" },
        time: { type: "string", description: "HH:MM en 24 horas" },
        week: { type: "string", description: "Semana ISO AAAA-Wss, por ejemplo 2026-W52. Sin ella, la semana actual." },
        at: { type: "string", description: "Alternativa a date + time: ISO 8601 con zona" },
      },
    },
  },
  {
    name: "list_tasks",
    description: "Lista las tareas generales, que no dependen del calendario, con su id.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_task",
    description: "Crea una tarea general, sin fecha.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: { title: { type: "string" }, notes: { type: "string" } },
    },
  },
  {
    name: "mark_done",
    description: "Marca como hecho un recordatorio, o una tarea si isTask es true.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" }, isTask: { type: "boolean" } },
    },
  },
  {
    name: "brief_today",
    description: "Fecha de hoy y resumen de lo pendiente, incluidos los recordatorios atrasados.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
];

async function callTool(name, args, db, tz) {
  switch (name) {
    case "list_reminders": {
      const rows = filterReminders(await listReminders(db), args.scope || "today", tz);
      return { reminders: rows.map((r) => ({ id: r.id, done: r.done, notes: r.notes, description: describeReminder(r, tz) })) };
    }
    case "create_reminder": {
      const reminder = await createReminder(db, args, tz);
      return { id: reminder.id, message: `Creado: ${describeReminder(reminder, tz)}` };
    }
    case "list_tasks":
      return { tasks: (await listTasks(db)).map(({ id, title, notes, done }) => ({ id, title, notes, done })) };
    case "create_task": {
      const task = await createTask(db, args);
      return { id: task.id, message: `Tarea creada: ${task.title}` };
    }
    case "mark_done": {
      if (typeof args.id !== "string") throw new HttpError(400, "Falta el id.");
      if (args.isTask) await updateTask(db, args.id, { done: true });
      else await updateReminder(db, args.id, { done: true }, tz);
      return { message: "Marcado como hecho." };
    }
    case "brief_today": {
      const [reminders, tasks] = await Promise.all([listReminders(db), listTasks(db)]);
      return { today: civilToday(tz), timezone: tz, text: briefText({ reminders, tasks, tz }) };
    }
    default:
      throw new HttpError(400, `Herramienta desconocida: ${name}`);
  }
}

export async function handleMcp(request, env) {
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") || "");
  if (!bearer || !(await tokensMatch(bearer[1], env.API_KEY))) {
    return json({ error: "Falta la API key o no es correcta." }, 401, { "www-authenticate": "Bearer" });
  }
  if (request.method !== "POST") return json({ error: "Usa POST." }, 405, { allow: "POST" });

  const { id, method, params = {} } = await readJson(request);
  // Las notificaciones no llevan id y no esperan respuesta.
  if (id === undefined) return new Response(null, { status: 202 });
  const reply = (result) => json({ jsonrpc: "2.0", id, result });

  if (method === "initialize") {
    return reply({
      protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "recorda", version: "1.0.0" },
    });
  }
  if (method === "ping") return reply({});
  if (method === "tools/list") return reply({ tools: TOOLS });
  if (method === "tools/call") {
    try {
      const result = await callTool(params.name, params.arguments || {}, env.DB, pickTimezone(null, env));
      return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 2) }] });
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      const text = err instanceof HttpError ? err.message : "Error interno";
      return reply({ content: [{ type: "text", text }], isError: true });
    }
  }
  return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Método no encontrado" } });
}
