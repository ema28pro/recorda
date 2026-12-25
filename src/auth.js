import { HttpError, isLocalHost } from "./http.js";

const EXAMPLE_SECRETS = new Set([
  "cambia-esto-ya",
  "cambia-esto-por-una-clave-larga",
  "otra-clave-larga-distinta",
]);

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 8;

function bytesToB64url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function b64urlToBytes(value) {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return new Uint8Array(digest);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function tokensMatch(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !given || !expected) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  return timingSafeEqual(a, b);
}

async function hmac(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return bytesToB64url(new Uint8Array(sig));
}

export async function signSession(secret) {
  const payload = bytesToB64url(new TextEncoder().encode(JSON.stringify({
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
  })));
  const sig = await hmac(secret, payload);
  return `${payload}.${sig}`;
}

export async function verifySession(token, secret) {
  if (!token || !secret) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expected = await hmac(secret, payload);
  if (!(await tokensMatch(sig, expected))) return false;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
    return typeof data.exp === "number" && data.exp > Date.now();
  } catch {
    return false;
  }
}

export function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export function sessionCookie(value, request, { clear = false } = {}) {
  const secure = new URL(request.url).protocol === "https:";
  const parts = [
    `session=${value || ""}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    clear ? "Max-Age=0" : "Max-Age=2592000",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function assertSecrets(env, request) {
  if (!env.APP_PASSWORD || env.APP_PASSWORD.length < 8) {
    throw new HttpError(503, "APP_PASSWORD no está configurada o tiene menos de 8 caracteres.");
  }
  if (!env.API_KEY || env.API_KEY.length < 16) {
    throw new HttpError(503, "API_KEY no está configurada o tiene menos de 16 caracteres.");
  }
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) {
    throw new HttpError(503, "SESSION_SECRET no está configurada o tiene menos de 16 caracteres.");
  }
  if (!isLocalHost(request) && (EXAMPLE_SECRETS.has(env.APP_PASSWORD) || EXAMPLE_SECRETS.has(env.API_KEY) || EXAMPLE_SECRETS.has(env.SESSION_SECRET))) {
    throw new HttpError(503, "Los secretos de ejemplo no valen fuera de localhost. Configúralos con wrangler secret put.");
  }
}

export async function authenticate(request, env) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (match && await tokensMatch(match[1], env.API_KEY || "")) {
    return { ok: true, via: "bearer" };
  }
  const cookie = readCookie(request, "session");
  if (cookie && await verifySession(cookie, env.SESSION_SECRET || "")) {
    return { ok: true, via: "cookie" };
  }
  return { ok: false };
}

export async function assertLoginAllowed(db, ip) {
  const row = await db.prepare("SELECT failures, window_start FROM login_attempts WHERE ip = ?").bind(ip).first();
  if (!row) return;
  const start = Date.parse(row.window_start);
  if (Number.isNaN(start) || Date.now() - start >= WINDOW_MS) return;
  if (row.failures >= MAX_FAILS) {
    throw new HttpError(429, "Demasiados intentos. Espera unos minutos.");
  }
}

export async function recordLoginFailure(db, ip) {
  const row = await db.prepare("SELECT failures, window_start FROM login_attempts WHERE ip = ?").bind(ip).first();
  const now = Date.now();
  const fresh = !row || Number.isNaN(Date.parse(row.window_start)) || now - Date.parse(row.window_start) >= WINDOW_MS;
  const failures = fresh ? 1 : row.failures + 1;
  const windowStart = fresh ? new Date(now).toISOString() : row.window_start;
  await db.prepare(`
    INSERT INTO login_attempts (ip, failures, window_start) VALUES (?, ?, ?)
    ON CONFLICT(ip) DO UPDATE SET failures = excluded.failures, window_start = excluded.window_start
  `).bind(ip, failures, windowStart).run();
}

export async function clearLoginFailures(db, ip) {
  await db.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
}
