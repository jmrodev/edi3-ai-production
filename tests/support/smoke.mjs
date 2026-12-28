// Recorre el servicio ya instalado: Word, PDF con una página escaneada, foto, texto, búsqueda y pregunta.
// Uso: node tests/support/smoke.mjs http://127.0.0.1:8000 CLAVE
// Hace de Gemini en :9099, así que el servicio tiene que correr con GOOGLE_GEMINI_BASE_URL apuntando ahí.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const [base, key] = process.argv.slice(2);
const GROUP = 'prueba-instalacion';
const images = [];

const gemini = http.createServer(async (req, res) => {
  let raw = '';
  for await (const part of req) raw += part;
  const body = JSON.parse(raw || '{}');
  res.setHeader('Content-Type', 'application/json');
  if (req.url.includes('batchEmbedContents')) {
    return res.end(JSON.stringify({ embeddings: body.requests.map(() => ({ values: [1, 2, 3] })) }));
  }
  const image = body.contents[0].parts[0].inlineData;
  if (image) images.push(Buffer.from(image.data, 'base64'));
  const text = image ? 'Guardia nocturna: interno 402' : JSON.stringify({ answer: 'Interno 402.', found: true, sources: [1] });
  res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }));
});
await new Promise(resolve => gemini.listen(9099, '127.0.0.1', resolve));

async function call(method, path, body) {
  const isFile = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method,
    headers: { 'x-api-key': key, ...(body ? { 'Content-Type': isFile ? 'application/octet-stream' : 'application/json' } : {}) },
    body: isFile ? body : body && JSON.stringify(body)
  });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}

for (let i = 0; ; i++) {
  if (await fetch(`${base}/health`).then(res => res.ok, () => false)) break;
  assert.ok(i < 60, 'El servicio no arrancó');
  await sleep(1000);
}

const fixture = name => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
const files = [
  ['aranceles.docx', fixture('aranceles.docx'), /Consulta \| 5000/],
  ['reglamento.pdf', fixture('mixto.pdf'), /licencias[\s\S]*interno 402/],
  ['cartel.png', Buffer.from('89504e470d0a1a0a', 'hex'), /interno 402/],
  ['visitas.txt', Buffer.from('Las visitas son de 16 a 18.'), /16 a 18/]
];
for (const [name, file, expected] of files) {
  const start = Date.now();
  const { id } = await call('POST', `/api/v1/drafts?tenantId=${GROUP}&filename=${name}`, file);
  let draft;
  do {
    await sleep(300);
    draft = await call('GET', `/api/v1/drafts/${id}?tenantId=${GROUP}`);
    assert.ok(Date.now() - start < 120000, `${name}: tardó demasiado`);
  } while (draft.status === 'processing');
  assert.match(draft.content, expected, `${name}: ${draft.status} ${draft.note}`);
  await call('POST', `/api/v1/drafts/${id}/approve?tenantId=${GROUP}&replace=true`);
  console.log(`ok ${name} (${Date.now() - start} ms)`);
}
// La página escaneada llegó dibujada como JPEG.
assert.ok(images.some(image => image.subarray(0, 3).toString('hex') === 'ffd8ff'));

const found = await call('POST', '/api/v1/knowledge/search', { tenantId: GROUP, query: '¿Cuánto sale la consulta?' });
assert.equal(found.searchMode, 'hybrid');
assert.ok(found.results.some(result => result.documentId === 'aranceles' && result.matchedBy.length === 2));
assert.equal((await call('POST', '/api/v1/ask', { tenantId: GROUP, question: '¿Qué interno tiene la guardia?' })).found, true);

const { documents } = await call('GET', `/api/v1/knowledge/documents?tenantId=${GROUP}`);
for (const { documentId } of documents) await call('DELETE', `/api/v1/knowledge/documents/${documentId}?tenantId=${GROUP}`);
console.log('ok búsqueda y pregunta');
gemini.close();
gemini.closeAllConnections();
