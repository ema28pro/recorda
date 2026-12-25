import { json, readJson, HttpError, sameOrigin, clientIp } from "./http.js";
import { assertSecrets, authenticate, assertLoginAllowed, recordLoginFailure, clearLoginFailures, sessionCookie, signSession, tokensMatch } from "./auth.js";
import { listReminders, getReminder, createReminder, updateReminder, deleteReminder, listTasks, getTask, createTask, updateTask, deleteTask } from "./store.js";
import { pickTimezone, briefText, describeReminder, filterReminders } from "./reminders.js";
import { handleMcp } from "./mcp.js";

async function handleApi(request, env, db) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const tz = pickTimezone(url.searchParams.get("tz"), env);

  if (method !== "GET" && !sameOrigin(request)) throw new HttpError(403, "Origen no permitido.");

  if (path === "/api/login" && method === "POST") {
    const { password } = await readJson(request);
    if (!password) throw new HttpError(400, "Falta la contraseña.");
    const ip = clientIp(request);
    await assertLoginAllowed(db, ip);
    if (!(await tokensMatch(password, env.APP_PASSWORD))) {
      await recordLoginFailure(db, ip);
      throw new HttpError(401, "Contraseña incorrecta.");
    }
    await clearLoginFailures(db, ip);
    const token = await signSession(env.SESSION_SECRET);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(token, request) });
  }

  if (path === "/api/logout" && method === "POST") {
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", request, { clear: true }) });
  }

  const auth = await authenticate(request, env);
  if (!auth.ok) throw new HttpError(401, "No autorizado. Inicia sesión.");

  if (path === "/api/me") return json({ ok: true, tz });

  if (path === "/api/reminders") {
    if (method === "GET") {
      const scope = url.searchParams.get("scope") || "today";
      return json({ reminders: filterReminders(await listReminders(db), scope, tz), tz });
    }
    if (method === "POST") {
      return json({ reminder: await createReminder(db, await readJson(request), tz) });
    }
  }

  if (path.startsWith("/api/reminders/")) {
    const id = path.split("/")[3];
    if (method === "GET") {
      const reminder = await getReminder(db, id);
      if (!reminder) throw new HttpError(404, "No encontrado");
      return json({ reminder, description: describeReminder(reminder, tz) });
    }
    if (method === "PATCH" || method === "PUT") {
      return json({ reminder: await updateReminder(db, id, await readJson(request), tz) });
    }
    if (method === "DELETE") {
      await deleteReminder(db, id);
      return json({ ok: true });
    }
  }

  if (path === "/api/tasks") {
    if (method === "GET") return json({ tasks: await listTasks(db) });
    if (method === "POST") return json({ task: await createTask(db, await readJson(request)) });
  }

  if (path.startsWith("/api/tasks/")) {
    const id = path.split("/")[3];
    if (method === "GET") {
      const task = await getTask(db, id);
      if (!task) throw new HttpError(404, "No encontrado");
      return json({ task });
    }
    if (method === "PATCH" || method === "PUT") {
      return json({ task: await updateTask(db, id, await readJson(request)) });
    }
    if (method === "DELETE") {
      await deleteTask(db, id);
      return json({ ok: true });
    }
  }

  if (path === "/api/brief" && method === "GET") {
    const [reminders, tasks] = await Promise.all([listReminders(db), listTasks(db)]);
    return json({ text: briefText({ reminders, tasks, tz }), tz });
  }

  throw new HttpError(404, "Ruta no encontrada");
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const isMcp = pathname === "/mcp" || pathname.startsWith("/mcp/");
    if (!isMcp && !pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      assertSecrets(env, request);
      if (isMcp) return await handleMcp(request, env);
      return await handleApi(request, env, env.DB);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: "Error interno del servidor" }, 500);
    }
  },
};
