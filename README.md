# Recordatorios

Una aplicación simple y bonita de recordatorios y tareas, diseñada para ser usada tanto desde el navegador como a través de **Grok Bot** vía MCP.

Está desplegada completamente gratis en **Cloudflare Workers + D1** (persistencia real, no se borra).

## Características

- Recordatorios con hora exacta (`datetime`)
- Recordatorios solo para un día (`date`)
- Recordatorios para una semana entera sin día específico (`week`)
- Lista de tareas generales independientes del calendario (chuleables)
- Resumen diario legible
- Grok Bot puede crear recordatorios, marcar como hechos, listar y pedir resúmenes a través del endpoint MCP
- Interfaz moderna, oscura y accesible
- Sin base de datos que caduque (D1 es persistente)

## Instalación y despliegue

```bash
# 1. Instalar dependencias
npm install

# 2. Crear la base de datos D1 (actualiza automáticamente wrangler.toml)
npm run db:create

# 3. Aplicar la migración
npm run db:migrate

# 4. Configurar secretos (elige contraseñas fuertes y largas)
npm run secret:password     # Contraseña para login manual
npm run secret:api          # API key que usará Grok Bot (Bearer)
npm run secret:session      # Secreto para firmar cookies de sesión

# 5. Desplegar
npm run deploy
```

Después del deploy, abre la URL que te da Wrangler. La primera vez inicia sesión con la contraseña que configuraste.

## Cómo conectar Grok Bot

1. Ve a Grok Bot (desktop o móvil)
2. Pídele que conecte un MCP:
   ```
   Conecta un MCP en https://TU-WORKER.TU-SUBDOMINIO.workers.dev/mcp
   Usa autenticación Bearer con la API key que configuraste.
   ```
3. Una vez conectado, puedes decirle cosas como:
   - "Crea un recordatorio para mañana a las 10:00 de Reunión con marketing"
   - "Lista mis recordatorios de hoy"
   - "Marca como hecho el recordatorio de la compra"
   - "Dame un resumen de hoy"

El MCP expone herramientas `create_reminder`, `list_reminders`, `create_task`, `list_tasks`, `mark_done`, `brief_today`.

## Estructura

- `public/index.html` — Frontend completo (Tailwind + vanilla JS)
- `src/index.js` — Worker principal (API + MCP + sirve assets)
- `src/store.js` — CRUD de recordatorios y tareas
- `src/reminders.js` — Lógica de fechas y normalización (usa solo strings civil)
- `migrations/0001_init.sql` — Esquema de D1

## Notas importantes

- Los datos viven en D1 (SQLite distribuido de Cloudflare). No se pierden.
- El frontend es una SPA servida desde el mismo Worker.
- La autenticación es simple (contraseña + cookie firmada). Para uso personal es suficiente.
- Grok Bot se autentica con la API key vía Bearer token.

¿Quieres que añada notificaciones push, repetición de recordatorios, categorías o exportar a iCal? Dime y lo ampliamos.

¡Disfruta tu nuevo sistema de recordatorios!
