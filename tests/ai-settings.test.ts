import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

const GOOD_KEY = 'clave-buena-0123456789abcd';
const BAD_KEY = 'clave-mala-0123456789abcd';
const used: { key: string; model: string }[] = [];

// Gemini de mentira: lista modelos y responde preguntas solo con la clave buena.
const server = http.createServer((req, res) => {
  req.resume();
  const key = String(req.headers['x-goog-api-key']);
  const model = /models\/([^:?]+):generateContent/.exec(req.url || '')?.[1];
  const send = (status: number, body: object) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (key !== GOOD_KEY) return send(400, { error: { code: 400, message: `API key not valid: ${key}` } });
  if (model) {
    used.push({ key, model });
    return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'De 9 a 18.', found: true, sources: [1] }) }] } }] });
  }
  return send(200, { models: ['gemini-3.5-flash-lite', 'gemini-9-pro', 'gemini-embedding-2'].map(name => ({
    name: `models/${name}`, supportedGenerationMethods: ['generateContent']
  })) });
});

describe('configuración de la IA por API', () => {
  let app: any;
  const call = async (method: string, payload?: object, key = 'maestra') => {
    const res = await app.inject({ method, url: '/api/v1/admin/ai', payload, headers: { 'x-api-key': key } });
    return { status: res.statusCode, body: res.json(), raw: res.body };
  };

  before(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.API_KEYS = 'maestra:*,tienda:tienda';
    process.env.OLLAMA_URL = 'http://127.0.0.1:9';
    process.env.EMBEDDINGS_PROVIDER = 'none';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    delete process.env.SQLITE_DB_PATH;
    app = (await import('../src/app.js')).buildApp();
  });
  after(() => server.close());

  it('solo entra una clave con acceso a todos los proyectos', async () => {
    assert.equal((await call('GET', undefined, 'nada')).status, 401);
    assert.equal((await call('GET', undefined, 'tienda')).status, 403);
    assert.equal((await call('PUT', { apiKey: GOOD_KEY }, 'tienda')).status, 403);
  });

  it('sin API_KEYS la administración queda cerrada', async () => {
    const saved = process.env.API_KEYS;
    delete process.env.API_KEYS;
    const open = (await import('../src/app.js')).buildApp();
    process.env.API_KEYS = saved;
    assert.equal((await open.inject({ method: 'GET', url: '/api/v1/admin/ai' })).statusCode, 403);
  });

  it('dice qué proyectos ve cada clave', async () => {
    const me = async (key: string) => (await app.inject({ url: '/api/v1/me', headers: { 'x-api-key': key } })).json();
    assert.deepEqual(await me('tienda'), { admin: false, canWrite: true, projects: ['tienda'] });
    assert.equal((await me('maestra')).admin, true);
    assert.equal((await app.inject({ url: '/api/v1/me' })).statusCode, 401);
  });

  it('no guarda una clave que Google rechaza, ni la repite', async () => {
    const res = await call('PUT', { apiKey: BAD_KEY });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'KEY_REJECTED');
    assert.ok(!res.raw.includes(BAD_KEY));
    assert.equal((await call('GET')).body.keyConfigured, false);
  });

  it('guarda clave y modelo, los usa sin reiniciar y no devuelve la clave', async () => {
    const res = await call('PUT', { apiKey: GOOD_KEY, model: 'gemini-9-pro' });
    assert.equal(res.status, 200);
    assert.ok(!res.raw.includes(GOOD_KEY));
    assert.equal(res.body.keyHint, 'abcd');
    assert.equal(res.body.keySource, 'api');
    assert.deepEqual(res.body.models, ['gemini-3.5-flash-lite', 'gemini-9-pro']);

    const { knowledgeService } = await import('../src/services/knowledge.js');
    await knowledgeService.indexDocument('tienda', 'horarios', 'Horarios', 'Los horarios son de 9 a 18.');
    const { aiService } = await import('../src/services/ai.js');
    await aiService.ask({ tenantId: 'tienda', question: '¿Qué horarios tienen?', limit: 5 });
    assert.deepEqual(used.at(-1), { key: GOOD_KEY, model: 'gemini-9-pro' });
  });

  it('rechaza un modelo que la clave no tiene', async () => {
    assert.equal((await call('PUT', { model: 'gemini-inventado' })).body.error, 'UNKNOWN_MODEL');
    assert.equal((await call('PUT', {})).status, 400);
  });

  it('se puede volver al .env', async () => {
    const res = await call('DELETE');
    assert.equal(res.body.keyConfigured, false);
    assert.equal(res.body.model, 'gemini-3.5-flash-lite');
  });
});
