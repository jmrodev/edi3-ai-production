import 'dotenv/config';
import { buildApp } from './app.js';
import { knowledgeService } from './services/knowledge.js';

const app = buildApp();
const port = Number(process.env.PORT) || 8000;
const host = process.env.HOST || '0.0.0.0';

async function start() {
  try {
    await app.listen({ port, host });
    console.log(`[rag] Servidor HTTP escuchando en http://${host}:${port}`);
    knowledgeService.startCompleting();
  } catch (err) {
    console.error('Error al iniciar el servidor:', err);
    process.exit(1);
  }
}

if (!process.env.API_KEYS) {
  console.warn('[rag] API_KEYS sin definir: cualquiera que llegue al servicio puede usarlo.');
}
if (!process.env.SQLITE_DB_PATH) {
  console.warn('[rag] SQLITE_DB_PATH sin definir: los documentos se pierden al reiniciar.');
}

start();
