import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const WEB = 'clave-de-la-web-0123456789-wxyz';

// Gemini de mentira: informa siempre 1000 tokens de entrada, 100 de salida y 50 de "pensar".
let status = 200;
const server = http.createServer(async (req, res) => {
  let raw = '';
  for await (const part of req) raw += part;
  res.writeHead(status, { 'Content-Type': 'application/json' });
  if (status !== 200) return res.end(JSON.stringify({ error: { code: status, message: 'falla de prueba' } }));
  const found = !raw.includes('SIN_RESPUESTA');
  const text = raw.includes('inlineData') ? 'Texto de la foto' : JSON.stringify({ answer: found ? 'De 9 a 18.' : '', found, sources: [1] });
  res.end(JSON.stringify({
    candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 50 }
  }));
});
const COST = (1000 * 0.3 + 150 * 2.5) / 1e6;

const dir = mkdtempSync(path.join(tmpdir(), 'rag-uso-'));
let app: any;
let modules: any;

const as = (key: string) => async (method: string, url: string, payload?: any) => {
  const res = await app.inject({
    method, url, payload,
    headers: { 'x-api-key': key, ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) }
  });
  return { status: res.statusCode, body: res.body ? res.json() : undefined, raw: res.body };
};
const master = as('maestra');
const web = as(WEB);
const usageOf = async (match: (a: any) => boolean) => (await master('GET', '/api/v1/admin/usage')).body.apps.find(match);
const webUsage = () => usageOf(a => a.keyHint === 'wxyz');
const queries = async (filter = '') => (await master('GET', `/api/v1/admin/queries${filter}`)).body.queries;
const setLimits = async (limits: object) =>
  master('PUT', `/api/v1/admin/usage/${(await webUsage()).app}`, { name: null, dailyQueries: null, monthlyUsd: null, ...limits });
const ask = (question: string) => web('POST', '/api/v1/ask', { tenantId: 'publicos', question });
const search = (query: string) => web('POST', '/api/v1/knowledge/search', { tenantId: 'publicos', query });

before(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GEMINI_API_KEY = 'de-prueba';
  process.env.EMBEDDINGS_PROVIDER = 'none';
  process.env.OLLAMA_URL = 'http://127.0.0.1:9';
  process.env.MODEL_RETRY_DELAY_MS = '1';
  process.env.RATE_LIMIT_MAX = '10000';
  process.env.API_KEYS = `maestra:*,${WEB}:leer=publicos,editor:publicos`;
  process.env.SQLITE_DB_PATH = path.join(dir, 'rag.db');
  delete process.env.GEMINI_MODEL;
  delete process.env.QUERY_LOG_DAYS;
  modules = {
    app: await import('../src/app.js'),
    db: await import('../src/db.js'),
    log: await import('../src/services/query-log.js'),
    usage: await import('../src/services/usage.js'),
    drafts: await import('../src/services/drafts.js'),
    backup: await import('../src/services/backup.js')
  };
  app = modules.app.buildApp();
  await master('POST', '/api/v1/knowledge/documents', {
    tenantId: 'publicos', documentId: 'horarios', title: 'Horarios', content: 'Los horarios de la Sala Azul son de 9 a 18.'
  });
});
after(async () => {
  await app.close();
  server.close();
  modules.log.queryLog.close();
  modules.db.dbInstance.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('uso por clave', () => {
  it('cuenta la consulta y el gasto real a nombre de la clave que preguntó', async () => {
    assert.equal((await ask('¿Qué horarios tienen?')).body.found, true);
    const { today, month, projects, readOnly } = await webUsage();
    assert.deepEqual([projects, readOnly], [['publicos'], true]);
    assert.deepEqual([today.queries, today.tokensIn, today.tokensOut], [1, 1000, 150]);
    assert.ok(Math.abs(today.costUsd - COST) < 1e-9);
    assert.deepEqual(month, today);
    assert.equal((await usageOf(a => a.projects.includes('*'))).today.queries, 0);
  });

  it('una respuesta que no sirvió se cobra, y un pedido rechazado por Google no', async () => {
    const before = (await webUsage()).today;
    status = 400;
    assert.equal((await ask('¿Qué horarios tienen?')).body.ok, false);
    status = 200;
    await ask('horarios SIN_RESPUESTA');
    const { today } = await webUsage();
    assert.ok(Math.abs(today.costUsd - before.costUsd - COST) < 1e-9);
    assert.equal(today.notFound - before.notFound, 1);
  });

  it('leer una foto se anota a la clave que la subió, aunque se lea después', async () => {
    const editor = as('editor');
    const editorUsage = () => usageOf(a => !a.readOnly && a.projects[0] === 'publicos');
    // La cola la arranca otra clave.
    await Promise.all([
      master('POST', '/api/v1/drafts?tenantId=publicos&filename=a.png', PNG),
      editor('POST', '/api/v1/drafts?tenantId=publicos&filename=b.png', PNG),
      editor('POST', '/api/v1/drafts?tenantId=publicos&filename=c.png', PNG)
    ]);
    await modules.drafts.draftService.whenIdle();
    assert.equal((await editorUsage()).today.tokensIn, 2000);
    assert.equal((await usageOf(a => a.projects.includes('*'))).today.tokensIn, 1000);
  });

  it('un modelo desconocido se cuenta como el más caro, y Ollama es gratis', () => {
    const { costUsd } = modules.usage;
    assert.equal(costUsd('gemini-99-nuevo', 1e6, 1e6), 24);
    assert.equal(costUsd('ollama-qwen2.5:3b', 1e6, 1e6), 0);
  });

  it('solo lo ve el administrador, y no muestra las claves', async () => {
    for (const url of ['/api/v1/admin/usage', '/api/v1/admin/queries']) {
      assert.equal((await web('GET', url)).status, 403);
      assert.equal((await as('editor')('GET', url)).status, 403);
    }
    const { raw } = await master('GET', '/api/v1/admin/usage');
    for (const key of [WEB, 'maestra', 'editor']) assert.ok(!raw.includes(key));
  });

  it('el límite por minuto es de cada clave', async () => {
    process.env.RATE_LIMIT_MAX = '2';
    const limited = modules.app.buildApp();
    process.env.RATE_LIMIT_MAX = '10000';
    const me = async (key: string) => (await limited.inject({ url: '/api/v1/me', headers: { 'x-api-key': key } })).statusCode;
    assert.deepEqual([await me('editor'), await me('editor'), await me('editor'), await me('maestra')], [200, 200, 429, 200]);
    // Con claves inventadas no se consigue más cupo.
    assert.deepEqual([await me('x1'), await me('x2'), await me('x3')], [401, 401, 429]);
    await limited.close();
  });
});

describe('tope por clave', () => {
  it('por día: rechaza lo que se pasa, sin frenar a las demás', async () => {
    const { queries: used } = (await webUsage()).today;
    assert.equal((await setLimits({ name: 'Web', dailyQueries: used + 2 })).status, 200);
    const results = await Promise.all([1, 2, 3, 4].map(() => search('horarios')));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 429, 429]);
    assert.equal(results.find(r => r.status === 429)!.body.error, 'LIMIT_REACHED');
    assert.equal((await as('editor')('POST', '/api/v1/knowledge/search', { tenantId: 'publicos', query: 'horarios' })).status, 200);
    const now = await webUsage();
    assert.deepEqual([now.name, now.today.queries, now.today.rejected], ['Web', used + 2, 2]);
  });

  it('por mes: frena consultas y archivos, pero deja guardar correcciones', async () => {
    const editorId = (await usageOf(a => !a.readOnly && a.projects[0] === 'publicos')).app;
    const editor = as('editor');
    await master('PUT', `/api/v1/admin/usage/${editorId}`, { name: null, dailyQueries: null, monthlyUsd: 0.0001 });
    assert.equal((await editor('POST', '/api/v1/ask', { tenantId: 'publicos', question: 'horarios' })).status, 429);
    assert.equal((await editor('POST', '/api/v1/drafts?tenantId=publicos&filename=d.png', PNG)).status, 429);
    assert.equal((await editor('PUT', '/api/v1/knowledge/documents/horarios?tenantId=publicos', {
      title: 'Horarios', content: 'Los horarios de la Sala Azul son de 8 a 17.'
    })).status, 200);
    await master('PUT', `/api/v1/admin/usage/${editorId}`, { name: null, dailyQueries: null, monthlyUsd: null });
    assert.equal((await editor('POST', '/api/v1/knowledge/search', { tenantId: 'publicos', query: 'horarios' })).status, 200);
  });

  it('se renueva a la medianoche de Argentina y el día 1', () => {
    const { VectorDatabase } = modules.db;
    let now = new Date('2026-12-31T23:30:00Z'); // 20:30 del 31
    const usage = new modules.usage.UsageService(new VectorDatabase(':memory:'), () => now);
    usage.saveLimits('web', { name: null, dailyQueries: 1, monthlyUsd: 1 });
    usage.admitQuery('web');
    now = new Date('2027-01-01T02:59:00Z');
    assert.throws(() => usage.admitQuery('web'), /por día/);
    usage.runAs('web', () => usage.recordModel('gemini-4-carbon', 1e6, 0));
    assert.throws(() => usage.admitQuery('web'), /por mes/);
    now = new Date('2027-01-01T03:00:00Z');
    usage.admitQuery('web');
  });

  it('rechaza valores inválidos y claves que no existen', async () => {
    for (const limits of [{ dailyQueries: -1 }, { dailyQueries: 1.5 }, { monthlyUsd: '5' }, { otro: 1 }]) {
      assert.equal((await setLimits(limits)).status, 400);
    }
    assert.equal((await master('PUT', '/api/v1/admin/usage/no-existe', { name: null, dailyQueries: 1, monthlyUsd: null })).status, 404);
    await setLimits({});
  });
});

describe('registro de preguntas', () => {
  it('anota qué se preguntó, qué se encontró y qué no; un saludo no cuenta como faltante', async () => {
    await master('DELETE', '/api/v1/admin/queries');
    await search('¿qué horarios tienen?');
    await search('¿aceptan mascotas?');
    await search('hola, buenas tardes');
    const all = await queries();
    assert.deepEqual(all.map((q: any) => [q.question, q.outcome, q.documents]), [
      ['¿aceptan mascotas?', 'not_found', []],
      ['¿qué horarios tienen?', 'found', ['Horarios']]
    ]);
    assert.deepEqual((await queries('?outcome=not_found')).map((q: any) => q.question), ['¿aceptan mascotas?']);
    assert.deepEqual(await queries(`?limit=1&before=${all[0].id}`), [all[1]]);
    assert.equal((await master('GET', '/api/v1/admin/queries?outcome=otro')).status, 400);
  });

  it('anota los mensajes entrantes, sin el teléfono', async () => {
    await web('POST', '/api/v1/inbound-message', { tenantId: 'publicos', phone: '+5491122334455', message: 'horarios de la Sala Azul' });
    const [last] = await queries();
    assert.equal(last.question, 'horarios de la Sala Azul');
    assert.ok(!JSON.stringify(last).includes('22334455'));
  });

  it('tapa los datos personales y conserva lo que sirve', () => {
    const known = new Set(['sala', 'azul', 'horarios']);
    const mask = (text: string) => modules.log.maskPersonalData(text, (word: string) => known.has(word.toLowerCase()));
    const cases: [string, string][] = [
      ['Mi DNI es 35.123.456 y el tel (249) 411-2233', 'Mi DNI es [número] y el tel [número]'],
      ['escribime a ana.p@correo.com.ar', 'escribime a [correo]'],
      ['nació el 12/03/2021', 'nació el [número]'],
      ['Hola, soy la mamá de Tomás Pérez de la Sala Azul', 'Hola, soy la mamá de [nombre] de la Sala Azul'],
      ['Juana Gómez no va hoy', '[nombre] no va hoy'],
      ['Quiero turno con el Dr. Perez o la Dra. Ana Ruiz', 'Quiero turno con el Dr. [nombre] o la Dra. [nombre]'],
      ['me llamo juan perez', 'me llamo [nombre]'],
      ['¿cómo se llama la directora?', '¿cómo se llama la directora?'],
      ['¿Aceptan OSDE? Cuesta $15.000 de 9:30 a 12:30', '¿Aceptan OSDE? Cuesta $15.000 de 9:30 a 12:30']
    ];
    for (const [text, expected] of cases) assert.equal(mask(text), expected);
  });

  it('no queda en la copia de seguridad ni en la base de los documentos', async () => {
    await search('¿tienen estacionamiento?');
    const copy = path.join(dir, 'copia.db');
    await modules.backup.copyDatabase(path.join(dir, 'rag.db'), copy, path.join(dir, 'rag.db'));
    assert.ok(!readFileSync(copy).includes('estacionamiento'));
    assert.ok(existsSync(path.join(dir, 'consultas.db')));
  });

  it('borrar no deja rastros en el archivo', async () => {
    await search('¿tienen estacionamiento?');
    assert.equal((await master('DELETE', '/api/v1/admin/queries')).status, 204);
    assert.deepEqual(await queries(), []);
    for (const suffix of ['', '-wal']) {
      const file = path.join(dir, `consultas.db${suffix}`);
      assert.ok(!existsSync(file) || !readFileSync(file).includes('estacionamiento'));
    }
  });

  it('se borra solo al cumplirse el plazo, y con 0 no guarda nada', () => {
    const { QueryLog, queryLogDaysFrom } = modules.log;
    let now = new Date('2026-12-01T12:00:00Z');
    const entry = { app: 'web', tenantId: 'publicos', question: 'hay lugar', outcome: 'not_found', documents: [] };
    const log = new QueryLog(':memory:', 30, () => false, () => now);
    log.record(entry);
    now = new Date('2026-12-31T11:00:00Z');
    log.purge();
    assert.equal(log.list({ limit: 10 }).length, 1);
    now = new Date('2026-12-31T12:00:00Z');
    log.purge();
    assert.equal(log.list({ limit: 10 }).length, 0);

    const off = new QueryLog(':memory:', queryLogDaysFrom({ QUERY_LOG_DAYS: '0' }), () => false);
    off.record(entry);
    assert.equal(off.list({ limit: 10 }).length, 0);
    assert.equal(queryLogDaysFrom({}), 30);
    assert.throws(() => queryLogDaysFrom({ QUERY_LOG_DAYS: 'un mes' }));
  });

  it('si no se puede anotar, igual se responde', async () => {
    const { queryLog } = modules.log;
    const { addUsage } = modules.db.dbInstance;
    modules.db.dbInstance.addUsage = () => { throw new Error('disco lleno'); };
    const { db } = queryLog;
    queryLog.db = { prepare: () => { throw new Error('disco lleno'); } };
    try {
      assert.equal((await search('horarios')).status, 200);
    } finally {
      queryLog.db = db;
      modules.db.dbInstance.addUsage = addUsage;
    }
  });
});
