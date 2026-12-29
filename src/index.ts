import 'dotenv/config';
import { applyPendingRestore, startBackups } from './services/backup.js';

const dbPath = process.env.SQLITE_DB_PATH;

// Antes de importar la app, que abre la base.
const replaced = dbPath && applyPendingRestore(dbPath);
if (replaced) console.log(`[rag] Se restauró la copia de seguridad. Lo que había quedó en copias/${replaced}`);

const { buildApp } = await import('./app.js');
const { knowledgeService } = await import('./services/knowledge.js');
const { queryLog } = await import('./services/query-log.js');

const app = buildApp();
const port = Number(process.env.PORT) || 8000;
const host = process.env.HOST || '0.0.0.0';

async function start() {
  try {
    await app.listen({ port, host });
    console.log(`[rag] Servidor HTTP escuchando en http://${host}:${port}`);
    knowledgeService.startCompleting();
    queryLog.startPurging();
    if (dbPath) startBackups(dbPath);
  } catch (err) {
    console.error('Error al iniciar el servidor:', err);
    process.exit(1);
  }
}

if (!process.env.API_KEYS) {
  console.warn('[rag] API_KEYS sin definir: cualquiera que llegue al servicio puede usarlo.');
}
if (!dbPath) {
  console.warn('[rag] SQLITE_DB_PATH sin definir: los documentos se pierden al reiniciar.');
}

start();
