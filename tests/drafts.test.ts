import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

// Gemini de mentira: transcribe siempre lo mismo y anota qué recibió.
let answer: { status: number; text?: string; finishReason?: string };
let received: { mimeType: string; data: string }[] = [];
const gemini = http.createServer(async (req, res) => {
  let raw = '';
  for await (const part of req) raw += part;
  received.push(JSON.parse(raw).contents[0].parts[0].inlineData);
  res.writeHead(answer.status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(answer.status === 200
    ? { candidates: [{ content: { parts: [{ text: answer.text }] }, finishReason: answer.finishReason || 'STOP' }] }
    : { error: { code: answer.status, message: 'falla de prueba' } }));
});

describe('archivos con revisión', () => {
  let app: any;
  let drafts: any;
  const as = (key: string) => async (method: string, url: string, payload?: any) => {
    const res = await app.inject({
      method, url, payload,
      headers: { 'x-api-key': key, ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}) }
    });
    const json = String(res.headers['content-type']).includes('json');
    return { status: res.statusCode, body: json ? res.json() : res.rawPayload, headers: res.headers };
  };
  const master = as('maestra');
  const upload = async (filename: string, file: Buffer, tenantId = 'personal') => {
    const { status, body } = await master('POST', `/api/v1/drafts?tenantId=${tenantId}&filename=${encodeURIComponent(filename)}`, file);
    if (status !== 202) return { status, ...body };
    await drafts.whenIdle();
    return (await master('GET', `/api/v1/drafts/${body.id}?tenantId=${tenantId}`)).body;
  };
  const find = async (query: string, tenantId = 'personal') =>
    (await master('POST', '/api/v1/knowledge/search', { tenantId, query })).body.results;

  before(async () => {
    await new Promise<void>(resolve => gemini.listen(0, '127.0.0.1', resolve));
    process.env.GOOGLE_GEMINI_BASE_URL = `http://127.0.0.1:${(gemini.address() as AddressInfo).port}`;
    process.env.GEMINI_API_KEY = 'clave-de-prueba';
    process.env.MODEL_RETRY_DELAY_MS = '1';
    process.env.EMBEDDINGS_PROVIDER = 'none';
    process.env.RATE_LIMIT_MAX = '10000';
    process.env.API_KEYS = 'maestra:*,app-publica:leer=publicos,editor:publicos,app-total:leer=*';
    delete process.env.SQLITE_DB_PATH;
    app = (await import('../src/app.js')).buildApp();
    drafts = (await import('../src/services/drafts.js')).draftService;
  });
  beforeEach(() => {
    answer = { status: 200, text: 'Guardia nocturna: interno 402' };
    received = [];
  });
  after(async () => {
    await app.close();
    gemini.close();
  });

  it('no se usa hasta aprobarlo, y se usa el texto corregido', async () => {
    const draft = await upload('Turnos_guardia.txt', Buffer.from('La guardia empieza a las 20 hs, sector berenjena.'));
    assert.equal(draft.status, 'ready');
    assert.equal(draft.title, 'Turnos guardia');
    assert.deepEqual(await find('berenjena'), []);

    const url = `/api/v1/drafts/${draft.id}`;
    const saved = await master('PUT', `${url}?tenantId=personal`, { title: 'Guardias', content: 'La guardia empieza a las 21 hs, sector zapallo.' });
    assert.equal(saved.status, 200);
    assert.deepEqual(await find('zapallo'), []);

    const approved = await master('POST', `${url}/approve?tenantId=personal`);
    assert.equal(approved.status, 201);
    assert.equal(approved.body.documentId, 'guardias');
    assert.equal((await find('zapallo'))[0].documentId, 'guardias');
    assert.deepEqual(await find('berenjena'), []);
    assert.equal((await master('GET', `${url}?tenantId=personal`)).status, 404);
  });

  it('no pisa un documento existente sin avisar', async () => {
    const first = await upload('Normas.txt', Buffer.from('Texto original de las normas.'));
    await master('POST', `/api/v1/drafts/${first.id}/approve?tenantId=personal`);
    const second = await upload('Normas.txt', Buffer.from('Texto nuevo de las normas.'));
    const url = `/api/v1/drafts/${second.id}/approve?tenantId=personal`;
    assert.equal((await master('POST', url)).body.error, 'ALREADY_EXISTS');
    assert.match((await find('normas'))[0].content, /original/);
    assert.equal((await master('POST', `${url}&replace=true`)).status, 201);
    assert.match((await find('normas'))[0].content, /nuevo/);
  });

  it('Word: conserva las filas de las tablas', async () => {
    const { content, status } = await upload('aranceles.docx', fixture('aranceles.docx'));
    assert.equal(status, 'ready');
    assert.match(content, /señas & depósitos/);
    assert.match(content, /^Consulta \| 5000$/m);
    assert.match(content, /^- Traer DNI$/m);
  });

  it('PDF: solo manda a Gemini la página escaneada', async () => {
    const { content, note } = await upload('reglamento.pdf', fixture('mixto.pdf'));
    assert.match(content, /licencias se piden con diez dias[\s\S]*interno 402/);
    assert.match(note, /compará/);
    assert.equal(received.length, 1);
    assert.equal(received[0]!.mimeType, 'image/jpeg');
    assert.equal(Buffer.from(received[0]!.data, 'base64').subarray(0, 3).toString('hex'), 'ffd8ff');
  });

  it('PDF: si Gemini falla, conserva lo que se pudo leer y dice qué falta', async () => {
    answer = { status: 503 };
    const draft = await upload('reglamento.pdf', fixture('mixto.pdf'));
    assert.equal(draft.status, 'ready');
    assert.match(draft.content, /licencias/);
    assert.match(draft.content, /\[Página 2: no se pudo leer\]/);
    assert.match(draft.note, /páginas: 2/);
  });

  it('foto: la lee Gemini, y si falla se puede reintentar', async () => {
    answer = { status: 500 };
    const draft = await upload('cartel.png', PNG);
    assert.equal(draft.status, 'error');
    const url = `/api/v1/drafts/${draft.id}`;
    assert.equal((await master('POST', `${url}/approve?tenantId=personal`)).status, 400);

    answer = { status: 200, text: 'Horario de visitas: 16 a 18' };
    assert.equal((await master('POST', `${url}/retry?tenantId=personal`)).status, 202);
    await drafts.whenIdle();
    const retried = (await master('GET', `${url}?tenantId=personal`)).body;
    assert.equal(retried.status, 'ready');
    assert.match(retried.content, /16 a 18/);
    const original = await master('GET', `${url}/file?tenantId=personal`);
    assert.equal(original.headers['content-type'], 'image/png');
    assert.deepEqual(original.body, PNG);
  });

  it('una transcripción cortada no se da por buena', async () => {
    answer = { status: 200, text: 'Horario de', finishReason: 'MAX_TOKENS' };
    assert.equal((await upload('cartel.png', PNG)).status, 'error');
  });

  it('acepta textos viejos de Windows', async () => {
    assert.match((await upload('viejo.txt', Buffer.from('Atención a niños', 'latin1'))).content, /Atención a niños/);
  });

  it('rechaza lo que no puede leer, mire o no la extensión', async () => {
    for (const [name, file] of [
      ['programa.exe', Buffer.from('MZ\0\0')], ['falso.txt', Buffer.from('hola\0')], ['pagina.html', Buffer.from('<html>')],
      ['viejo.doc', Buffer.from('d0cf11e0a1b11ae1', 'hex')], ['vacio.pdf', Buffer.alloc(0)]
    ] as const) {
      assert.ok([400, 415].includes((await upload(name, file)).status), name);
    }
    const broken = await upload('roto.pdf', Buffer.from('%PDF-1.4 roto'));
    assert.equal(broken.status, 'error');
    assert.match(broken.note, /dañado/);
    assert.equal((await upload('grande.txt', Buffer.alloc(15 * 1024 * 1024, 'a'))).status, 413);
  });

  it('un grupo no ve los borradores de otro', async () => {
    const draft = await upload('secreto.txt', Buffer.from('Sueldos del personal, uso interno.'));
    const editor = as('editor');
    for (const [method, suffix] of [['GET', ''], ['GET', '/file'], ['POST', '/approve'], ['POST', '/retry'], ['DELETE', '']] as const) {
      const url = `/api/v1/drafts/${draft.id}${suffix}`;
      assert.equal((await editor(method, `${url}?tenantId=personal`)).status, 403, method + suffix);
      assert.equal((await editor(method, `${url}?tenantId=publicos`)).status, 404, method + suffix);
      assert.equal((await editor(method, url)).status, 400, method + suffix);
    }
    assert.equal((await master('GET', `/api/v1/drafts/${draft.id}?tenantId=personal`)).status, 200);
  });

  it('una clave de solo lectura consulta, pero no modifica ni ve borradores', async () => {
    await master('POST', '/api/v1/knowledge/documents', { tenantId: 'publicos', documentId: 'horarios', title: 'Horarios', content: 'Abre de 9 a 18 horas.' });
    const reader = as('app-publica');
    const found = await reader('POST', '/api/v1/knowledge/search', { tenantId: 'publicos', query: 'horarios' });
    assert.equal(found.body.results[0].documentId, 'horarios');
    assert.equal((await reader('POST', '/api/v1/knowledge/search', { tenantId: 'personal', query: 'horarios' })).status, 403);
    assert.equal((await reader('GET', '/api/v1/knowledge/documents?tenantId=publicos')).status, 200);
    assert.deepEqual((await reader('GET', '/api/v1/me')).body, { admin: false, canWrite: false, projects: ['publicos'] });

    const blocked: [string, string, any?][] = [
      ['POST', '/api/v1/knowledge/documents', { tenantId: 'publicos', documentId: 'x1', title: 'Falso', content: 'Texto plantado.' }],
      ['DELETE', '/api/v1/knowledge/documents/horarios?tenantId=publicos'],
      ['POST', '/api/v1/drafts?tenantId=publicos&filename=a.txt', Buffer.from('Texto plantado.')],
      ['GET', '/api/v1/drafts?tenantId=publicos']
    ];
    for (const [method, url, payload] of blocked) assert.equal((await reader(method, url, payload)).status, 403, `${method} ${url}`);
    assert.equal((await as('app-total')('GET', '/api/v1/admin/ai')).status, 403);
    assert.equal((await as('app-total')('GET', '/api/v1/me')).body.admin, false);
  });

  it('el administrador ve los grupos nombrados en las claves aunque estén vacíos', async () => {
    assert.ok((await master('GET', '/api/v1/me')).body.projects.includes('publicos'));
  });

  describe('corregir un documento en uso', () => {
    const url = (id: string, tenantId = 'correcciones') => `/api/v1/knowledge/documents/${id}?tenantId=${tenantId}`;
    const load = (documentId: string, title: string, content: string) =>
      master('POST', '/api/v1/knowledge/documents', { tenantId: 'correcciones', documentId, title, content });
    const approve = async (filename: string, text: string, extra = '') => {
      const draft = await upload(filename, Buffer.from(text), 'correcciones');
      return master('POST', `/api/v1/drafts/${draft.id}/approve?tenantId=correcciones${extra}`);
    };

    it('se ve entero, se corrige y las búsquedas usan lo corregido', async () => {
      const content = 'La salida es a las 12, puerta berenjena.\n' + 'Detalle del recorrido. '.repeat(100);
      await load('salida', 'Salida', content);
      const doc = await master('GET', url('salida'));
      assert.equal(doc.status, 200);
      assert.equal(doc.body.title, 'Salida');
      assert.equal(doc.body.content, content);

      const saved = await master('PUT', url('salida'), { title: 'Horario de salida', content: 'La salida es a las 13, puerta zapallo.' });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.documentId, 'salida');
      assert.equal((await find('zapallo', 'correcciones'))[0].title, 'Horario de salida');
      assert.deepEqual(await find('berenjena', 'correcciones'), []);
    });

    it('no crea documentos ni acepta datos inválidos', async () => {
      const text = { title: 'Nuevo', content: 'Texto que no debería quedar.' };
      assert.equal((await master('GET', url('no-existe'))).status, 404);
      assert.equal((await master('PUT', url('no-existe'), text)).status, 404);
      assert.equal((await master('GET', url('no-existe'))).status, 404);
      await load('valido', 'Válido', 'Texto original y válido.');
      for (const bad of [{ title: 'Válido' }, { ...text, content: 'corto' }, { ...text, content: 'con nulo \0 adentro' }, { ...text, extra: 1 }]) {
        assert.equal((await master('PUT', url('valido'), bad)).status, 400, JSON.stringify(bad));
      }
      assert.equal((await master('GET', url('valido'))).body.content, 'Texto original y válido.');
    });

    it('respeta los grupos y las claves de solo lectura', async () => {
      await load('reservado', 'Reservado', 'Contenido solo de este grupo.');
      const text = { title: 'Reservado', content: 'Texto cambiado por otro.' };
      const editor = as('editor');
      assert.equal((await editor('GET', url('reservado'))).status, 403);
      assert.equal((await editor('PUT', url('reservado'), text)).status, 403);
      assert.equal((await editor('GET', url('reservado', 'publicos'))).status, 404);
      assert.equal((await editor('PUT', url('reservado', 'publicos'), text)).status, 404);
      assert.equal((await as('app-total')('GET', url('reservado'))).status, 200);
      assert.equal((await as('app-total')('PUT', url('reservado'), text)).status, 403);
    });

    it('el título nuevo no puede ser el de otro documento', async () => {
      await load('menu-a', 'Menú de lunes', 'Fideos con salsa.');
      await load('menu-b', 'Menú de martes', 'Milanesas con puré.');
      const clash = await master('PUT', url('menu-b'), { title: 'menu de LUNES', content: 'Milanesas con puré.' });
      assert.equal(clash.status, 409);
      assert.equal(clash.body.error, 'ALREADY_EXISTS');
    });

    it('si ya había dos con el mismo título, igual se puede corregir el texto', async () => {
      await load('doble-a', 'Repetido', 'Primer texto repetido.');
      await load('doble-b', 'Repetido', 'Segundo texto repetido.');
      assert.equal((await master('PUT', url('doble-b'), { title: 'Repetido', content: 'Segundo texto corregido.' })).status, 200);
    });

    it('cargar otro archivo no pisa uno que cambió de título', async () => {
      await approve('Cuotas.txt', 'Las cuotas de 2026 vencen el 10.');
      await master('PUT', url('cuotas'), { title: 'Cuotas 2026', content: 'Las cuotas de 2026 vencen el 12.' });

      const other = await approve('Cuotas.txt', 'Las cuotas de 2027 vencen el 5.');
      assert.equal(other.status, 201);
      assert.notEqual(other.body.documentId, 'cuotas');
      assert.match((await master('GET', url('cuotas'))).body.content, /el 12/);
    });

    it('cargar un archivo con el título nuevo reemplaza el corregido, avisando', async () => {
      await approve('Paseos.txt', 'Los paseos son los viernes.');
      await master('PUT', url('paseos'), { title: 'Salidas del año', content: 'Los paseos son los jueves.' });
      assert.equal((await approve('Salidas del año.txt', 'Los paseos son los martes.')).body.error, 'ALREADY_EXISTS');
      const replaced = await approve('Salidas del año.txt', 'Los paseos son los martes.', '&replace=true');
      assert.equal(replaced.body.documentId, 'paseos');
      assert.match((await master('GET', url('paseos'))).body.content, /martes/);
    });
  });

  it('un permiso mal escrito impide arrancar', async () => {
    const { ApiKeys } = await import('../src/auth.js');
    for (const config of ['clave:lee=publicos', 'clave:leer=', 'clave:publicos|leer=personal']) {
      assert.throws(() => new ApiKeys(config), /API_KEYS/, config);
    }
  });

  it('un reinicio no deja borradores leyéndose para siempre', async () => {
    const { VectorDatabase } = await import('../src/db.js');
    const { DraftService } = await import('../src/services/drafts.js');
    const db = new VectorDatabase();
    db.insertDraft({ id: 'uno', tenantId: 't1', filename: 'a.txt', type: 'text/plain', title: 'A', file: Buffer.from('a') });
    const service = new DraftService(db, null as any, async () => '');
    assert.equal(service.get('t1', 'uno').status, 'error');
    db.close();
  });
});
