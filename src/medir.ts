/**
 * Mide si la búsqueda encuentra lo correcto y descarta lo que no responde.
 *
 *   node dist/medir.js                            documentos y preguntas de ejemplo (inventados)
 *   node dist/medir.js GRUPO < preguntas.json     documentos ya cargados en ese grupo
 *
 * preguntas.json: [{ "pregunta": "...", "documentos": ["id-del-documento"] }]
 * Con "documentos": [] se espera que no devuelva nada.
 */
import { text } from 'node:stream/consumers';
import { z } from 'zod';
import { dbInstance, VectorDatabase } from './db.js';
import { EJEMPLO } from './medir-ejemplo.js';
import { aiSettings } from './services/ai-settings.js';
import { createEmbeddingProvider } from './services/embeddings.js';
import { KnowledgeService, minRelevanceFrom } from './services/knowledge.js';

const PreguntasSchema = z.array(z.object({
  pregunta: z.string().min(1).max(2000),
  documentos: z.array(z.string())
}).strict()).min(1);

export interface Medicion {
  documentos: { documentId: string; title: string; content: string }[];
  preguntas: z.infer<typeof PreguntasSchema>;
}

const LIMIT = 4;

const group = process.argv[2];
const service = new KnowledgeService(
  group ? dbInstance : new VectorDatabase(),
  createEmbeddingProvider(process.env, () => aiSettings.apiKey),
  minRelevanceFrom(process.env)
);

const tenantId = group || 'ejemplo';
const preguntas = group ? PreguntasSchema.parse(JSON.parse(await text(process.stdin))) : EJEMPLO.preguntas;
if (!group) {
  for (const d of EJEMPLO.documentos) await service.indexDocument(tenantId, d.documentId, d.title, d.content);
}

const conRespuesta = { total: 0, sinFiltro: 0, conFiltro: 0 };
const sinRespuesta = { total: 0, sinFiltro: 0, conFiltro: 0 };
const fragmentos = { sinFiltro: 0, conFiltro: 0 };
const modos = new Set<string>();

for (const { pregunta, documentos } of preguntas) {
  const { candidates, searchMode } = await service.rank(tenantId, pregunta, LIMIT);
  modos.add(searchMode);
  const antes = candidates.slice(0, LIMIT);
  const ahora = service.keepRelevant(pregunta, candidates).slice(0, LIMIT);
  fragmentos.sinFiltro += antes.length;
  fragmentos.conFiltro += ahora.length;

  const acierta = (results: typeof candidates) => documentos.length === 0
    ? results.length === 0
    : results.some(r => documentos.includes(r.documentId));
  const grupo = documentos.length === 0 ? sinRespuesta : conRespuesta;
  grupo.total++;
  if (acierta(antes)) grupo.sinFiltro++;
  if (acierta(ahora)) grupo.conFiltro++;

  const detalle = candidates.slice(0, LIMIT).map(c => `${c.documentId} ${c.relevance.toFixed(2)}`).join(', ');
  console.log(`${acierta(ahora) ? 'bien' : 'MAL '}  ${pregunta}\n        ${detalle || 'nada'}`);
}

console.log(`
Búsqueda: ${[...modos].join(' y ')} (hybrid = palabras y significado, keyword = solo palabras)
El número al lado de cada documento es su relevancia: se descarta por debajo de ${service.minRelevance}.

                                           sin filtro   con filtro
Encuentra el documento correcto            ${conRespuesta.sinFiltro}/${conRespuesta.total}        ${conRespuesta.conFiltro}/${conRespuesta.total}
No devuelve nada si no hay respuesta       ${sinRespuesta.sinFiltro}/${sinRespuesta.total}         ${sinRespuesta.conFiltro}/${sinRespuesta.total}
Fragmentos devueltos en total              ${fragmentos.sinFiltro}          ${fragmentos.conFiltro}`);
