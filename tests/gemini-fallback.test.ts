import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

// Gemini de mentira: cada modelo contesta con la lista de estados que le toca; al terminarse, contesta bien.
const failures: Record<string, number[]> = {};
const calls: string[] = [];
const server = http.createServer((req, res) => {
  req.resume();
  const model = /models\/([^:]+):/.exec(req.url || '')?.[1] ?? '';
  calls.push(model);
  const status = failures[model]?.shift() ?? 200;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status === 200
    ? { candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'De 9 a 18.', found: true, sources: [1] }) }] } }] }
    : { error: { code: status, message: 'falla de prueba' } }));
});

describe('respaldo entre modelos de Gemini', () => {
  let service: any;
  const ask = () => service.ask({ tenantId: 'respaldo', question: '¿Qué horarios tienen?', limit: 5 });

  before(async () => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    process.env.GEMINI_API_KEY = 'de-prueba';
    process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.OLLAMA_URL = 'http://127.0.0.1:9';
    process.env.EMBEDDINGS_PROVIDER = 'none';
    process.env.MODEL_RETRY_DELAY_MS = '10';
    delete process.env.GEMINI_MODEL;
    delete process.env.SQLITE_DB_PATH;
    const { knowledgeService } = await import('../src/services/knowledge.js');
    await knowledgeService.indexDocument('respaldo', 'horarios', 'Horarios', 'Los horarios son de 9 a 18.');
    const { AIService } = await import('../src/services/ai.js');
    service = new AIService();
  });
  beforeEach(() => {
    calls.length = 0;
    for (const model of Object.keys(failures)) delete failures[model];
  });
  after(() => server.close());

  it('pasa al siguiente modelo si el principal está saturado', async () => {
    failures['gemini-3.5-flash-lite'] = [503];
    assert.equal((await ask()).engineUsed, 'gemini-3.1-flash-lite');
  });

  it('si están todos saturados, espera y vuelve a intentar una vez', async () => {
    failures['gemini-3.5-flash-lite'] = [429];
    failures['gemini-3.1-flash-lite'] = [503];
    failures['gemini-3.8-flash'] = [503];
    assert.equal((await ask()).engineUsed, 'gemini-3.5-flash-lite');
    assert.equal(calls.length, 4);
  });

  it('no insiste con una clave rechazada', async () => {
    for (const model of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']) failures[model] = [400, 400];
    assert.equal((await ask()).error, 'INFERENCE_UNAVAILABLE');
    assert.equal(calls.length, 3);
  });
});
