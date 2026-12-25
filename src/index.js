import { json, text, readJson, HttpError, sameOrigin, clientIp, isLocalHost } from "./http.js";
import { assertSecrets, authenticate, assertLoginAllowed, recordLoginFailure, clearLoginFailures, sessionCookie, signSession, readCookie } from "./auth.js";
import { listReminders, getReminder, createReminder, updateReminder, deleteReminder, listTasks, getTask, createTask, updateTask, deleteTask } from "./store.js";
import { pickTimezone, briefText, filterReminders } from "./reminders.js";

const ALLOWED_ORIGINS = new Set(["https://recordatorios.pages.dev", "http://localhost:8787", "https://recordatorios.example.com"]);

function corsHeaders(request) {
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "content-type, authorization, x-csrf-token",
    "access-control-allow-credentials": "true",
  });
  if (origin && (ALLOWED_ORIGINS.has(origin) || isLocalHost(request))) {
    headers.set("access-control-allow-origin", origin);
  }
  return headers;
}

async function handleApi(request, env, db) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const tz = pickTimezone(url.searchParams.get("tz"), env);

  if (path === "/api/login" && method === "POST") {
    const { password } = await readJson(request);
    if (!password) throw new HttpError(400, "Falta la contraseña.");
    await assertLoginAllowed(db, clientIp(request));
    if (!(await authenticate({ headers: new Headers({ authorization: `Bearer ${env.API_KEY}` }) }, env)).ok) {
      await recordLoginFailure(db, clientIp(request));
      throw new HttpError(401, "Contraseña incorrecta.");
    }
    await clearLoginFailures(db, clientIp(request));
    const token = await signSession(env.SESSION_SECRET);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(token, request) });
  }

  const auth = await authenticate(request, env);
  if (!auth.ok) throw new HttpError(401, "No autorizado. Inicia sesión.");

  if (path === "/api/me") return json({ ok: true, tz });

  if (path === "/api/reminders") {
    if (method === "GET") {
      const scope = url.searchParams.get("scope") || "today";
      const all = await listReminders(db);
      const filtered = filterReminders(all, scope, tz);
      return json({ reminders: filtered, tz });
    }
    if (method === "POST") {
      const body = await readJson(request);
      const reminder = await createReminder(db, body, tz);
      return json({ reminder });
    }
  }

  if (path.startsWith("/api/reminders/")) {
    const id = path.split("/")[3];
    if (method === "GET") {
      const reminder = await getReminder(db, id);
      if (!reminder) throw new HttpError(404, "No encontrado");
      return json({ reminder });
    }
    if (method === "PATCH" || method === "PUT") {
      const body = await readJson(request);
      const reminder = await updateReminder(db, id, body, tz);
      return json({ reminder });
    }
    if (method === "DELETE") {
      await deleteReminder(db, id);
      return json({ ok: true });
    }
  }

  if (path === "/api/tasks") {
    if (method === "GET") return json({ tasks: await listTasks(db) });
    if (method === "POST") {
      const body = await readJson(request);
      const task = await createTask(db, body);
      return json({ task });
    }
  }

  if (path.startsWith("/api/tasks/")) {
    const id = path.split("/")[3];
    if (method === "GET") {
      const task = await getTask(db, id);
      if (!task) throw new HttpError(404, "No encontrado");
      return json({ task });
    }
    if (method === "PATCH" || method === "PUT") {
      const body = await readJson(request);
      const task = await updateTask(db, id, body);
      return json({ task });
    }
    if (method === "DELETE") {
      await deleteTask(db, id);
      return json({ ok: true });
    }
  }

  if (path === "/api/brief") {
    const allReminders = await listReminders(db);
    const tasks = await listTasks(db);
    const text = briefText({ reminders: allReminders, tasks, tz });
    return json({ text, tz });
  }

  throw new HttpError(404, "Ruta no encontrada");
}

async function handleMcp(request, env, db) {
  const url = new URL(request.url);
  const tz = pickTimezone(null, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const body = await readJson(request);

  if (body.method === "initialize") {
    return json({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: { name: "recordatorios", version: "1.0.0" },
      },
    });
  }

  if (body.method === "tools/list") {
    return json({
      jsonrpc: "2.0",
      id: body.id,
      result: {
        tools: [
          {
            name: "list_reminders",
            description: "Lista todos los recordatorios. Usa scope='today', 'week', 'upcoming' o 'all'.",
            inputSchema: {
              type: "object",
              properties: { scope: { type: "string", enum: ["today", "week", "upcoming", "all"] } },
            },
          },
          {
            name: "create_reminder",
            description: "Crea un recordatorio. kind puede ser 'datetime', 'date' o 'week'. Para datetime usa 'at' o 'date'+'time'. Para week usa 'week' como '2026-W52'.",
            inputSchema: {
              type: "object",
              required: ["title", "kind"],
              properties: {
                title: { type: "string" },
                notes: { type: "string" },
                kind: { type: "string", enum: ["datetime", "date", "week"] },
                at: { type: "string", description: "ISO 8601 completo con zona" },
                date: { type: "string", description: "AAAA-MM-DD" },
                time: { type: "string", description: "HH:MM" },
                week: { type: "string", description: "AAAA-Wss" },
                done: { type: "boolean" },
              },
            },
          },
          {
            name: "mark_done",
            description: "Marca un recordatorio o tarea como completado.",
            inputSchema: {
              type: "object",
              required: ["id"],
              properties: { id: { type: "string" }, isTask: { type: "boolean" } },
            },
          },
          {
            name: "brief_today",
            description: "Devuelve un resumen legible de hoy (recordatorios + tareas pendientes).",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
    });
  }

  if (body.method === "tools/call") {
    const { name, arguments: args = {} } = body.params || {};
    let result;

    try {
      if (name === "list_reminders") {
        const scope = args.scope || "today";
        const all = await listReminders(db);
        const filtered = filterReminders(all, scope, tz);
        result = { reminders: filtered.map(r => ({ ...r, description: r.title + (r.startsAt ? ` a las ${r.startsAt.slice(11,16)}` : "") })) };
      } else if (name === "create_reminder") {
        const reminder = await createReminder(db, args, tz);
        result = { reminder, message: `Creado: ${reminder.title}` };
      } else if (name === "mark_done") {
        const id = args.id;
        if (args.isTask) {
          await updateTask(db, id, { done: true });
          result = { success: true, message: "Tarea marcada como hecha." };
        } else {
          await updateReminder(db, id, { done: true }, tz);
          result = { success: true, message: "Recordatorio marcado como hecho." };
        }
      } else if (name === "brief_today") {
        const allReminders = await listReminders(db);
        const tasks = await listTasks(db);
        result = { text: briefText({ reminders: allReminders, tasks, tz }) };
      } else {
        throw new Error("Tool desconocido");
      }

      return json({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      });
    } catch (err) {
      return json({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32603, message: err.message || "Error interno" },
      });
    }
  }

  return json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Método no encontrado" } }, 400);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const db = env.DB;

    try {
      assertSecrets(env, request);

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(request) });
      }

      if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
        return await handleMcp(request, env, db);
      }

      if (url.pathname.startsWith("/api/")) {
        const response = await handleApi(request, env, db);
        const headers = corsHeaders(request);
        for (const [k, v] of response.headers) headers.set(k, v);
        return new Response(response.body, { status: response.status, headers });
      }

      if (url.pathname === "/" || url.pathname === "/index.html") {
        return env.ASSETS.fetch(new Request(new URL("/index.html", request.url), request));
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof HttpError ? err.message : "Error interno del servidor";
      return json({ error: message }, status, corsHeaders(request));
    }
  },
};
