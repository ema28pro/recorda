# Recorda

Recordatorios y tareas en una página propia, con un servidor MCP para que **Grok Bot** pueda leerlos y crearlos. Funciona en el plan gratuito de **Cloudflare Workers + D1**.

## Qué hace

- Recordatorios con día y hora, solo para un día, o para una semana sin día fijo.
- Lista de tareas generales, independiente del calendario.
- Pestañas: Hoy (con los atrasados), Esta semana, Próximos, Tareas e Historial.
- Exportación de todo a CSV, desde **Historial → Exportar todo**.
- Nada se borra solo: los recordatorios hechos quedan en Historial. El tope es de 2.000 recordatorios y 2.000 tareas.

La app no envía notificaciones.

## Desplegar desde GitHub

1. **Base de datos.** En Cloudflare, crea una base D1 llamada `recorda` y copia su ID en `database_id`, dentro de `wrangler.toml`.
2. **Tablas.** En D1 → `recorda` → Console, ejecuta el contenido de `migrations/0001_init.sql`. Solo hace falta una vez.
3. **Worker.** En Workers & Pages, conecta el repositorio. Deja vacío el build command y usa `npx wrangler deploy` como deploy command.
4. **Secrets.** En el Worker → Settings → **Runtime variables and secrets**, crea estos tres con tipo **Secret** y pulsa Deploy:

| Nombre | Para qué sirve | Mínimo |
|---|---|---|
| `APP_PASSWORD` | Contraseña para entrar en la página | 8 caracteres |
| `API_KEY` | Clave que usa Grok Bot | 16 caracteres, sin espacios |
| `SESSION_SECRET` | Firma las sesiones; texto al azar | 16 caracteres |

> No los pongas en la sección **Builds**: esas variables solo existen durante la construcción y la app no las ve.

Cada push a `main` vuelve a desplegar. Los secrets se conservan.

La zona horaria que usa Grok Bot se cambia en `APP_TIMEZONE`, dentro de `wrangler.toml`. La página usa la del navegador.

## Conectar Grok Bot

En la app de escritorio: **Connect apps → Add a custom connector**.

| Campo | Valor |
|---|---|
| Tipo | HTTP |
| URL | `https://TU-WORKER.TU-SUBDOMINIO.workers.dev/mcp` |
| Header, nombre | `Authorization` |
| Header, valor | `Bearer TU_API_KEY` |
| OAuth client ID y secret | Vacíos |

> **La palabra `Bearer` es obligatoria.** El valor del header es `Bearer`, un espacio y la clave, sin comillas. Sin ella el servidor responde 401.
>
> En Cloudflare es al revés: `API_KEY` lleva solo la clave, **sin** `Bearer`.

Ejemplos de lo que puedes pedirle:

- "¿Qué tengo para hoy?"
- "Recuérdame mañana a las 10 llamar al dentista"
- "Agrega a mis tareas comprar café"

Herramientas: `list_reminders`, `create_reminder`, `list_tasks`, `create_task`, `mark_done` y `brief_today`. Grok Bot no puede editar ni borrar con ellas.

La `API_KEY` también da acceso completo a la API de la página, incluido borrar. No la compartas ni la subas al repositorio.

### Si no conecta

| Respuesta | Causa probable |
|---|---|
| 401 | Falta `Bearer`, o la clave no coincide con la de Cloudflare |
| 503 | Falta un secret, es demasiado corto o no se publicó |
| 405 | Normal al abrir `/mcp` con la clave pero sin POST |
| Error interno | Faltan las tablas (paso 2) |

El 404 al buscar OAuth es normal: Recorda no lo usa.

Para probar la clave en PowerShell:

```powershell
Invoke-RestMethod "https://TU-WORKER.TU-SUBDOMINIO.workers.dev/api/me" -Headers @{ Authorization = "Bearer TU_API_KEY" }
```

## Probar en local

Copia `.dev.vars.example` como `.dev.vars` y ejecuta:

```bash
npm install
npm run db:migrate:local
npm run dev
```

Abre `http://localhost:8787` y entra con la `APP_PASSWORD` de `.dev.vars`. Los datos locales no se mezclan con los de producción.

## Estructura

- `public/index.html`, `public/app.js`: la página
- `public/dates.js`: cálculos de fechas, compartidos con el servidor
- `src/index.js`: rutas de la API
- `src/mcp.js`: servidor MCP para Grok Bot
- `src/auth.js`: contraseña, sesiones y API key
- `src/store.js`: lectura y escritura en D1
- `src/reminders.js`: validación, filtros y resumen
- `migrations/`: esquema de la base de datos
