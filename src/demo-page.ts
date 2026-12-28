/** Página en /probar: con una sola clave se pregunta, se cargan documentos y, si es de administrador, se configura la IA. */
export const DEMO_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src blob:; form-action 'none'; frame-ancestors 'none'"
};

export const DEMO_PAGE = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Asistente con documentos</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 42rem; margin: 0 auto; padding: 1.5rem 1rem 4rem; color: #1c2321; background: #fff; }
  h1 { font-size: 1.5rem; margin: 0 0 1rem; }
  h2 { font-size: 1.1rem; margin: 2rem 0 .5rem; }
  label { display: block; margin: .75rem 0 .25rem; }
  input, select, textarea { width: 100%; box-sizing: border-box; font: inherit; padding: .5rem; border: 1px solid #7d8a86; border-radius: 4px; }
  textarea { min-height: 9rem; }
  button { font: inherit; margin-top: .75rem; padding: .5rem 1rem; border: 0; border-radius: 4px; background: #1f5f4f; color: #fff; cursor: pointer; }
  button:disabled { opacity: .6; }
  :focus-visible { outline: 3px solid #d08c1d; outline-offset: 2px; }
  li button { margin: 0 0 0 .5rem; padding: .1rem .5rem; }
  summary { cursor: pointer; }
  #volver { margin-left: .5rem; background: #5a6662; }
  #respuesta { white-space: pre-wrap; }
  details { margin: .5rem 0; }
  details p { white-space: pre-wrap; margin: .25rem 0 0 1rem; }
  nav { display: flex; flex-wrap: wrap; gap: .25rem; border-bottom: 1px solid #7d8a86; margin: 1rem 0; }
  nav button { margin: 0; background: none; color: #1f5f4f; border-radius: 4px 4px 0 0; }
  nav button[aria-pressed="true"] { background: #1f5f4f; color: #fff; }
  ol { padding-left: 1.25rem; }
  .secundario { background: #5a6662; }
  .peligro { background: #8a2f2f; }
  #revisar, #corregir { border: 1px solid #7d8a86; border-radius: 4px; padding: 0 1rem 1rem; margin-top: 1rem; }
  #texto, #texto-en-uso { min-height: 22rem; }
  #original-contenido { max-height: 26rem; overflow: auto; }
  #original img { max-width: 100%; border: 1px solid #7d8a86; }
  #borradores { list-style: none; padding: 0; }
  #borradores li { padding: .5rem 0; border-top: 1px solid #d5dbd9; }
  .aviso { display: block; color: #5a4300; }
  .incompleto { margin-left: .5rem; padding: .1rem .5rem; border: 1px solid #5a4300; border-radius: 4px; color: #5a4300; font-size: .85rem; }
  .clave-uso { border: 1px solid #7d8a86; border-radius: 4px; padding: .75rem 1rem 1rem; margin: 1rem 0; }
  .clave-uso h3 { font-size: 1rem; margin: 0; overflow-wrap: anywhere; }
  .clave-uso p { margin: .25rem 0; }
  .topes { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0 1rem; align-items: end; }
  #consultas { list-style: none; padding: 0; }
  #consultas li { padding: .5rem 0; border-top: 1px solid #d5dbd9; overflow-wrap: anywhere; }
  #consultas small { display: block; color: #5a6662; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<h1>Asistente con documentos</h1>

<form id="entrar">
  <label for="clave">Clave de acceso</label>
  <input id="clave" type="password" autocomplete="off" required>
  <button>Entrar</button>
</form>
<p id="estado-entrar" aria-live="polite"></p>

<div id="app" hidden>
  <div id="elegir-proyecto">
    <label for="proyecto">Grupo de documentos</label>
    <select id="proyecto"></select>
    <input id="proyecto-nuevo" aria-label="Nombre del grupo nuevo, en minúsculas y sin espacios" placeholder="nombre-del-grupo" pattern="[a-z0-9_\\-]{2,64}" hidden>
  </div>
  <nav aria-label="Secciones">
    <button type="button" data-tab="preguntas" aria-pressed="true">Preguntar</button>
    <button type="button" data-tab="docs" id="tab-docs" aria-pressed="false">Documentos</button>
    <button type="button" data-tab="ia" id="tab-ia" aria-pressed="false" hidden>Configurar IA</button>
    <button type="button" data-tab="uso" id="tab-uso" aria-pressed="false" hidden>Uso</button>
  </nav>

  <section id="preguntas">
    <form id="preguntar">
      <label for="pregunta">Tu pregunta</label>
      <input id="pregunta" required maxlength="2000">
      <button>Preguntar</button>
    </form>
    <div aria-live="polite"><p id="respuesta"></p><div id="fuentes"></div></div>
  </section>

  <section id="docs" hidden>
    <h2>Subir archivos</h2>
    <form id="subir">
      <label for="archivos">PDF, Word (.docx), texto o fotos, de hasta 14 MB cada uno</label>
      <input id="archivos" type="file" multiple required accept=".pdf,.docx,.txt,.md,.csv,image/jpeg,image/png,image/webp,image/heic,image/heif">
      <button>Subir</button>
    </form>
    <p id="estado-subir" aria-live="polite"></p>

    <div id="pendientes" hidden>
      <h2>Para revisar</h2>
      <p>Todavía no se usan en las respuestas.</p>
      <ul id="borradores"></ul>
    </div>

    <form id="revisar" hidden>
      <h2 id="revisar-titulo" tabindex="-1"></h2>
      <p id="revisar-nota" class="aviso"></p>
      <details id="original"><summary>Ver el original</summary><div id="original-contenido"></div></details>
      <label for="titulo-borrador">Título</label>
      <input id="titulo-borrador" required minlength="3" maxlength="200">
      <label for="texto">Texto: corregí lo que haga falta</label>
      <textarea id="texto" required minlength="10" maxlength="500000"></textarea>
      <button id="aprobar" value="aprobar">Usar este documento</button>
      <button value="guardar" class="secundario">Guardar y seguir después</button>
      <button id="cerrar" type="button" class="secundario">Cerrar sin guardar</button>
      <p id="estado-revisar" aria-live="polite"></p>
    </form>

    <h2>Documentos en uso</h2>
    <p id="incompletos" class="aviso" hidden></p>
    <ul id="documentos"></ul>
    <p id="estado" aria-live="polite"></p>

    <form id="corregir" hidden>
      <h2 id="corregir-titulo" tabindex="-1"></h2>
      <label for="titulo-en-uso">Título</label>
      <input id="titulo-en-uso" required minlength="3" maxlength="200">
      <label for="texto-en-uso">Texto</label>
      <textarea id="texto-en-uso" required minlength="10" maxlength="500000"></textarea>
      <button>Guardar cambios</button>
      <button id="cerrar-en-uso" type="button" class="secundario">Cerrar sin guardar</button>
      <p id="estado-corregir" aria-live="polite"></p>
    </form>
    <details>
      <summary>Escribir un documento a mano</summary>
      <form id="cargar">
        <label for="titulo">Título</label>
        <input id="titulo" required minlength="3" maxlength="200">
        <label for="contenido">Texto</label>
        <textarea id="contenido" required minlength="10" maxlength="50000"></textarea>
        <button>Agregar</button>
      </form>
    </details>
  </section>

  <section id="ia" hidden>
    <p id="clave-actual"></p>
    <h2>Cambiar la clave de Google</h2>
    <ol>
      <li>Abrí <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> con la cuenta de Google.</li>
      <li>Tocá <strong>Create API key</strong> (crear clave de API).</li>
      <li>Copiala, pegala acá abajo y tocá <strong>Guardar</strong>.</li>
    </ol>
    <form id="ajustes">
      <label for="clave-gemini">Clave de Google</label>
      <input id="clave-gemini" type="password" autocomplete="off" spellcheck="false">
      <label for="modelo">Modelo que responde</label>
      <select id="modelo"></select>
      <p><a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noopener noreferrer">Ver qué modelos son gratis y cuánto cuestan (en inglés)</a></p>
      <button>Guardar</button>
      <button id="volver" type="button" class="secundario">Usar la clave original</button>
    </form>
    <p id="estado-admin" aria-live="polite"></p>
  </section>

  <section id="uso" hidden>
    <h2>Preguntas</h2>
    <p id="guardado"></p>
    <label for="filtro">Mostrar</label>
    <select id="filtro">
      <option value="not_found">Las que no encontraron nada</option>
      <option value="">Todas</option>
      <option value="unavailable">Las que quedaron sin respuesta porque falló la IA</option>
    </select>
    <ul id="consultas"></ul>
    <button id="mas" type="button" class="secundario" hidden>Ver más</button>
    <button id="borrar-consultas" type="button" class="peligro" hidden>Borrar todas las preguntas</button>
    <p id="estado-consultas" aria-live="polite"></p>

    <h2>Claves</h2>
    <p>El gasto se calcula con los precios de lista de Google. Con una clave de Google gratuita no se paga, pero sirve para comparar. Lo que cada app gaste por su cuenta no aparece acá.</p>
    <div id="claves"></div>
    <p id="estado-uso" aria-live="polite"></p>
  </section>
</div>

<script>
const $ = id => document.getElementById(id);
const NUEVO = '+';
const tenant = () => $('proyecto').value === NUEVO ? $('proyecto-nuevo').value.trim() : $('proyecto').value;

async function api(method, path, body) {
  const headers = { 'x-api-key': $('clave').value };
  const isFile = body instanceof Blob;
  if (body) headers['Content-Type'] = isFile ? 'application/octet-stream' : 'application/json';
  const res = await fetch(path, { method, headers, body: isFile ? body : body && JSON.stringify(body) });
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = res.status === 204 ? null : isJson ? await res.json() : await res.blob();
  if (!res.ok) throw Object.assign(new Error(isJson ? data.message : 'el servidor respondió ' + res.status), { code: data.error });
  return data;
}

async function run(button, output, task) {
  if (button) button.disabled = true;
  output.textContent = 'Un momento…';
  try { output.textContent = await task(); } catch (err) { output.textContent = 'No se pudo: ' + err.message; }
  if (button) button.disabled = false;
}

// Dos títulos son el mismo aunque cambien tildes, mayúsculas o signos.
const titleKey = title => title.normalize('NFD').toLowerCase().replace(/\\p{M}/gu, '').replace(/[^\\p{L}\\p{N}]+/gu, '-').replace(/^-|-$/g, '');
function freeId(title, documents) {
  const base = titleKey(title).replace(/[^a-z0-9]+/g, '-').slice(0, 64).padEnd(2, '-');
  let id = base;
  for (let n = 2; documents.some(doc => doc.documentId === id); n++) id = base.slice(0, 58) + '-' + n;
  return id;
}

function showSources(items) {
  $('fuentes').replaceChildren(...items.map(item => {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const text = document.createElement('p');
    summary.textContent = item.title;
    text.textContent = item.content;
    details.append(summary, text);
    return details;
  }));
}

$('preguntar').addEventListener('submit', event => {
  event.preventDefault();
  showSources([]);
  run(event.submitter, $('respuesta'), async () => {
    const tenantId = tenant(), question = $('pregunta').value;
    const data = await api('POST', '/api/v1/ask', { tenantId, question });
    if (data.ok !== false) { showSources(data.sources); return data.answer; }
    const found = await api('POST', '/api/v1/knowledge/search', { tenantId, query: question });
    showSources(found.results);
    if (!found.results.length) return 'No hay un motor de IA disponible y la búsqueda no encontró nada relacionado.';
    return 'No hay un motor de IA disponible. Estos son los fragmentos que encontró la búsqueda:';
  });
});

$('cargar').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado'), async () => {
    const title = $('titulo').value;
    const { documents } = await api('GET', docUrl());
    if (documents.some(doc => titleKey(doc.title) === titleKey(title))) {
      throw new Error('ya hay un documento con ese título. Para cambiarlo, tocá Corregir en la lista.');
    }
    await api('POST', '/api/v1/knowledge/documents', {
      tenantId: tenant(), documentId: freeId(title, documents), title, content: $('contenido').value
    });
    event.target.reset();
    await list();
    return 'Documento agregado.';
  });
});

const docUrl = id => '/api/v1/knowledge/documents' + (id ? '/' + id : '') + '?tenantId=' + encodeURIComponent(tenant());
let shown = ''; // Lista que está en pantalla
let listTimer = null;
let editing = null; // { id, title, content } del documento en uso que está abierto

async function list() {
  const group = tenant();
  const { documents } = await api('GET', docUrl());
  if (group !== tenant()) return ''; // Se cambió de grupo mientras cargaba.
  // Mientras falte completar alguno, el aviso se actualiza solo. Si nada cambió, no se redibuja.
  clearTimeout(listTimer);
  const incomplete = documents.filter(doc => doc.semanticPending).length;
  if (incomplete) listTimer = setTimeout(() => { if (!$('docs').hidden) list().catch(() => {}); }, 15000);
  $('incompletos').hidden = !incomplete;
  $('incompletos').textContent = (incomplete === 1 ? 'Hay 1 documento incompleto' : 'Hay ' + incomplete + ' documentos incompletos')
    + ': por ahora se encuentran solo por palabras. Se completan solos cuando la IA lo permite. Si siguen así mañana, revisá la clave de Google.';
  if (shown === JSON.stringify(documents) && documents.length) return '';
  shown = JSON.stringify(documents);
  $('documentos').replaceChildren(...documents.map(doc => {
    const item = document.createElement('li');
    item.append(doc.title,
      button('Corregir', doc.title, '', () => openDocument(doc.documentId), $('estado')),
      button('Borrar', doc.title, 'peligro', async () => {
        if (!confirm('¿Borrar «' + doc.title + '»? No se puede deshacer.')) return '';
        await api('DELETE', docUrl(doc.documentId));
        if (editing?.id === doc.documentId) closeDocument();
        await list();
        return 'Borrado: ' + doc.title;
      }, $('estado')));
    if (doc.semanticPending) {
      const note = document.createElement('span');
      note.className = 'incompleto';
      note.textContent = 'Incompleto';
      item.append(note);
    }
    return item;
  }));
  return documents.length ? '' : 'Todavía no hay documentos en este grupo.';
}

// ---- Corregir un documento en uso ----
const documentChanged = () => editing
  && ($('titulo-en-uso').value !== editing.title || $('texto-en-uso').value !== editing.content);

function closeDocument() {
  editing = null;
  $('corregir').hidden = true;
}

async function openDocument(id) {
  if (documentChanged()) throw new Error('hay cambios sin guardar en «' + editing.title + '».');
  const group = tenant();
  const doc = await api('GET', docUrl(id));
  if (group !== tenant()) return '';
  $('corregir-titulo').textContent = 'Corregir: ' + doc.title;
  $('titulo-en-uso').value = doc.title;
  $('texto-en-uso').value = doc.content;
  // Se compara contra lo que quedó en los campos: el navegador puede ajustar los saltos de línea.
  editing = { id, title: $('titulo-en-uso').value, content: $('texto-en-uso').value };
  $('estado-corregir').textContent = '';
  $('corregir').hidden = false;
  $('corregir-titulo').focus();
  return '';
}

$('cerrar-en-uso').addEventListener('click', closeDocument);
$('corregir').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado-corregir'), async () => {
    if (!documentChanged()) return 'No había cambios para guardar.';
    const { id } = editing;
    const title = $('titulo-en-uso').value, content = $('texto-en-uso').value;
    await api('PUT', docUrl(id), { title, content });
    if (editing?.id === id) editing = { id, title, content };
    // Lo que se haya escrito mientras se guardaba queda abierto.
    if (!documentChanged()) closeDocument();
    await list();
    $('estado').textContent = 'Listo: «' + title + '» ya se usa con los cambios.';
    return '';
  });
});

// ---- Archivos para revisar ----
const draftUrl = (id, suffix = '', extra = '') =>
  '/api/v1/drafts' + (id ? '/' + id : '') + suffix + '?tenantId=' + encodeURIComponent(tenant()) + extra;
let reviewing = null; // { id, title, content } tal como están guardados
let originalUrl = null;
let refreshTimer = null;

$('subir').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado-subir'), async () => {
    if (!tenant()) throw new Error('primero elegí el grupo.');
    const files = [...$('archivos').files];
    const failed = [];
    for (const [index, file] of files.entries()) {
      $('estado-subir').textContent = 'Subiendo ' + (index + 1) + ' de ' + files.length + ': ' + file.name;
      try { await api('POST', draftUrl('', '', '&filename=' + encodeURIComponent(file.name)), file); }
      catch (err) { failed.push(file.name + ': ' + err.message); }
    }
    event.target.reset();
    await listDrafts();
    const done = files.length - failed.length;
    return [done ? done + (done === 1 ? ' archivo subido.' : ' archivos subidos.') : '', ...failed.map(f => 'No se pudo subir ' + f)].join(' ');
  });
});

function button(text, label, className, action, output = $('estado-subir')) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.setAttribute('aria-label', text + ' ' + label);
  element.className = className;
  element.addEventListener('click', () => run(element, output, action));
  return element;
}

async function listDrafts() {
  clearTimeout(refreshTimer);
  const group = tenant();
  const { drafts } = await api('GET', draftUrl(''));
  if (group !== tenant()) return; // Se cambió de grupo mientras cargaba.
  $('pendientes').hidden = !drafts.length;
  $('borradores').replaceChildren(...drafts.map(draft => {
    const item = document.createElement('li');
    const note = document.createElement('span');
    note.className = 'aviso';
    note.textContent = draft.status === 'processing' ? (draft.note || 'En espera') + '…' : draft.note || '';
    item.append(draft.title);
    if (draft.status === 'ready') item.append(button('Revisar', draft.title, '', () => openDraft(draft.id)));
    if (draft.status === 'error') item.append(button('Reintentar', draft.title, '', async () => {
      await api('POST', draftUrl(draft.id, '/retry'));
      await listDrafts();
      return '';
    }));
    item.append(button('Descartar', draft.title, 'peligro', async () => {
      await api('DELETE', draftUrl(draft.id));
      if (reviewing?.id === draft.id) closeDraft();
      await listDrafts();
      return 'Descartado: ' + draft.title;
    }), note);
    return item;
  }));
  if (drafts.some(draft => draft.status === 'processing')) {
    refreshTimer = setTimeout(() => { if (!$('docs').hidden) listDrafts().catch(() => {}); }, 3000);
  }
}

const hasChanges = () => reviewing
  && ($('titulo-borrador').value !== reviewing.title || $('texto').value !== reviewing.content);

function closeDraft() {
  reviewing = null;
  $('revisar').hidden = true;
  $('original').open = false;
  $('original-contenido').replaceChildren();
  if (originalUrl) URL.revokeObjectURL(originalUrl);
  originalUrl = null;
}

async function openDraft(id) {
  if (reviewing?.id !== id && hasChanges()) throw new Error('hay cambios sin guardar en «' + reviewing.title + '».');
  const draft = await api('GET', draftUrl(id));
  closeDraft();
  $('revisar-titulo').textContent = 'Revisar: ' + draft.filename;
  $('revisar-nota').textContent = draft.note || '';
  $('titulo-borrador').value = draft.title;
  $('texto').value = draft.content;
  // Se compara contra lo que quedó en los campos: el navegador puede ajustar los saltos de línea.
  reviewing = { id, title: $('titulo-borrador').value, content: $('texto').value };
  $('aprobar').textContent = 'Usar este documento';
  $('aprobar').value = 'aprobar';
  $('estado-revisar').textContent = '';
  $('revisar').hidden = false;
  $('revisar-titulo').focus();
  return '';
}

$('original').addEventListener('toggle', async () => {
  if (!$('original').open || originalUrl || !reviewing) return;
  const id = reviewing.id;
  try {
    const file = await api('GET', draftUrl(id, '/file'));
    if (reviewing?.id !== id) return;
    originalUrl = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = originalUrl;
    link.target = '_blank';
    link.textContent = 'Abrir el archivo en otra pestaña';
    const parts = [link];
    if (file.type.startsWith('image/')) {
      const image = document.createElement('img');
      image.src = originalUrl;
      image.alt = 'Archivo original';
      parts.push(image);
    }
    $('original-contenido').replaceChildren(...parts);
  } catch (err) { $('original-contenido').textContent = 'No se pudo abrir: ' + err.message; }
});

$('titulo-borrador').addEventListener('input', () => {
  $('aprobar').textContent = 'Usar este documento';
  $('aprobar').value = 'aprobar';
});
$('cerrar').addEventListener('click', closeDraft);
$('revisar').addEventListener('submit', event => {
  event.preventDefault();
  const action = event.submitter?.value || 'guardar';
  run(event.submitter, $('estado-revisar'), async () => {
    const { id } = reviewing;
    const title = $('titulo-borrador').value, content = $('texto').value;
    await api('PUT', draftUrl(id), { title, content });
    reviewing = { id, title, content };
    if (action === 'guardar') {
      await listDrafts();
      return 'Guardado. Todavía no se usa.';
    }
    if (action === 'reemplazar' && documentChanged()) {
      throw new Error('hay cambios sin guardar en «' + editing.title + '». Guardalos o cerralo primero.');
    }
    let result;
    try {
      result = await api('POST', draftUrl(id, '/approve', action === 'reemplazar' ? '&replace=true' : ''));
    } catch (err) {
      if (err.code !== 'ALREADY_EXISTS') throw err;
      $('aprobar').textContent = 'Reemplazar el que está en uso';
      $('aprobar').value = 'reemplazar';
      return 'Ya hay un documento con ese título. Podés reemplazarlo o cambiar el título.';
    }
    closeDraft();
    if (editing?.id === result.documentId) closeDocument();
    await Promise.all([list(), listDrafts()]);
    $('estado-subir').textContent = 'Listo: «' + title + '» ya se usa.';
    return '';
  });
});
addEventListener('beforeunload', event => { if (hasChanges() || documentChanged()) event.preventDefault(); });

const admin = (method, body) => api(method, '/api/v1/admin/ai', body);
let current;

function showSettings(data) {
  current = data;
  $('clave-actual').textContent = data.keyConfigured
    ? 'La IA está funcionando con una clave que termina en ' + data.keyHint + (data.keySource === 'env' ? ' (la original).' : ' (cargada desde acá).')
    : 'Falta la clave de Google: seguí estos pasos.';
  if (data.problem) $('clave-actual').textContent = 'La clave que termina en ' + data.keyHint + ' no está funcionando.';
  // El modelo en uso aparece aunque la lista no se haya podido traer.
  const models = [...new Set([data.model, ...data.models])];
  $('modelo').replaceChildren(...models.map(name => new Option(name, name, false, name === data.model)));
  return data.problem || '';
}

$('ajustes').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado-admin'), async () => {
    const body = {};
    const apiKey = $('clave-gemini').value.trim();
    if (apiKey) body.apiKey = apiKey;
    if ($('modelo').value !== current.model) body.model = $('modelo').value;
    if (!body.apiKey && !body.model) return 'No había cambios para guardar.';
    showSettings(await admin('PUT', body));
    $('clave-gemini').value = '';
    return 'Guardado. Ya se usa, sin reiniciar.';
  });
});

$('volver').addEventListener('click', () => run($('volver'), $('estado-admin'), async () => {
  showSettings(await admin('DELETE'));
  return 'Se volvió a la clave y el modelo originales.';
}));

// ---- Uso ----
const number = value => value.toLocaleString('es-AR');
// Los gastos chicos no se redondean a cero.
const dollars = value => 'US$ ' + value.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: value && value < 1 ? 4 : 2 });
const count = value => number(value) + (value === 1 ? ' consulta' : ' consultas');
const appNames = new Map([['sin-clave', 'Pedidos sin clave']]);

function keyName(app) {
  if (app.name) return app.name;
  if (app.kind === 'service') return 'Tareas del propio servicio';
  if (app.kind === 'open') return 'Pedidos sin clave';
  const which = app.keyHint ? 'Clave que termina en ' + app.keyHint : 'Clave ' + app.app.slice(0, 4);
  return app.kind === 'removed' ? which + ' (ya no existe)' : which;
}

function field(label, value, attributes) {
  const wrapper = document.createElement('label');
  const input = Object.assign(document.createElement('input'), attributes, { value: value ?? '' });
  wrapper.append(label, input);
  return { wrapper, input };
}

function keyCard(app) {
  const card = document.createElement('form');
  card.className = 'clave-uso';
  const title = document.createElement('h3');
  const access = document.createElement('p');
  const usage = document.createElement('p');
  title.textContent = keyName(app);
  if (app.kind === 'key') {
    access.textContent = (app.projects.includes('*') ? 'Todos los grupos' : 'Grupos: ' + app.projects.join(', ')) + (app.readOnly ? '. Solo consulta.' : '.');
  }
  usage.textContent = 'Hoy: ' + count(app.today.queries) + ', ' + dollars(app.today.costUsd)
    + '. Este mes: ' + count(app.month.queries) + ', ' + number(app.month.notFound) + ' sin encontrar nada, ' + dollars(app.month.costUsd) + '.';
  card.append(title, access, usage);
  if (app.month.rejected) {
    const rejected = document.createElement('p');
    rejected.className = 'aviso';
    rejected.textContent = 'Pedidos rechazados por el tope: ' + number(app.today.rejected) + ' hoy, ' + number(app.month.rejected) + ' este mes.';
    card.append(rejected);
  }
  if (app.kind !== 'key') return card;

  const name = field('Nombre', app.name, { maxLength: 60, placeholder: 'por ejemplo: web' });
  const daily = field('Consultas por día', app.dailyQueries, { type: 'number', min: 0, max: 1000000, step: 1, placeholder: 'sin tope' });
  const monthly = field('Dólares por mes', app.monthlyUsd, { type: 'number', min: 0, max: 100000, step: 'any', placeholder: 'sin tope' });
  const fields = document.createElement('div');
  fields.className = 'topes';
  fields.append(name.wrapper, daily.wrapper, monthly.wrapper);
  const save = document.createElement('button');
  save.textContent = 'Guardar';
  save.setAttribute('aria-label', 'Guardar ' + keyName(app));
  const status = document.createElement('p');
  status.setAttribute('aria-live', 'polite');
  const limit = input => input.value === '' ? null : Number(input.value);
  card.append(fields, save, status);
  card.addEventListener('submit', event => {
    event.preventDefault();
    run(save, status, async () => {
      const saved = await api('PUT', '/api/v1/admin/usage/' + app.app, {
        name: name.input.value.trim() || null, dailyQueries: limit(daily.input), monthlyUsd: limit(monthly.input)
      });
      Object.assign(app, saved);
      title.textContent = keyName(app);
      appNames.set(app.app, keyName(app));
      return 'Guardado. Ya se aplica.';
    });
  });
  return card;
}

async function loadUsage() {
  const { apps, queryLogDays } = await api('GET', '/api/v1/admin/usage');
  for (const app of apps) appNames.set(app.app, keyName(app));
  $('claves').replaceChildren(...apps.map(keyCard));
  $('guardado').textContent = queryLogDays
    ? 'Se borran solas a los ' + queryLogDays + ' días. Antes de guardarlas se tapan teléfonos, documentos, correos y nombres, pero alguno puede escaparse.'
    : 'Está configurado para no guardar ninguna pregunta.';
  return '';
}

let oldest = null; // La última pregunta que está en pantalla
async function loadQueries(more) {
  const outcome = $('filtro').value;
  const { queries } = await api('GET', '/api/v1/admin/queries?limit=50'
    + (outcome ? '&outcome=' + outcome : '') + (more && oldest ? '&before=' + oldest : ''));
  if (outcome !== $('filtro').value) return ''; // Se cambió el filtro mientras cargaba.
  const items = queries.map(query => {
    const item = document.createElement('li');
    const detail = document.createElement('small');
    const result = query.outcome === 'found' ? 'Encontró: ' + query.documents.join(', ')
      : query.outcome === 'not_found' ? 'No encontró nada' : 'Falló la IA';
    detail.textContent = [
      new Date(query.createdAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }),
      appNames.get(query.app) || 'Clave ' + query.app.slice(0, 4), query.tenantId, result
    ].join(' · ');
    item.append(query.question, detail);
    return item;
  });
  if (more) $('consultas').append(...items); else $('consultas').replaceChildren(...items);
  oldest = queries.length ? queries.at(-1).id : oldest;
  $('mas').hidden = queries.length < 50;
  $('borrar-consultas').hidden = !$('consultas').children.length;
  return $('consultas').children.length ? '' : 'No hay ninguna.';
}

$('filtro').addEventListener('change', () => run(null, $('estado-consultas'), () => loadQueries(false)));
$('mas').addEventListener('click', () => run($('mas'), $('estado-consultas'), () => loadQueries(true)));
$('borrar-consultas').addEventListener('click', () => run($('borrar-consultas'), $('estado-consultas'), async () => {
  if (!confirm('¿Borrar todas las preguntas guardadas, también las que no se ven con este filtro? No se puede deshacer.')) return '';
  await api('DELETE', '/api/v1/admin/queries');
  await loadQueries(false);
  return 'Borradas.';
}));

function loadDocs() {
  if (!tenant()) return;
  run(null, $('estado'), list);
  listDrafts().catch(err => { $('estado-subir').textContent = 'No se pudo: ' + err.message; });
}

function show(tab) {
  for (const button of document.querySelectorAll('nav button')) {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-pressed', active);
    $(button.dataset.tab).hidden = !active;
  }
  if (tab === 'docs') loadDocs();
  // Primero las claves: las preguntas muestran sus nombres.
  if (tab === 'uso') run(null, $('estado-uso'), loadUsage).then(() => run(null, $('estado-consultas'), () => loadQueries(false)));
  if (tab === 'ia') run(null, $('estado-admin'), async () => showSettings(await admin('GET')));
}
for (const button of document.querySelectorAll('nav button')) button.addEventListener('click', () => show(button.dataset.tab));

function projectChanged() {
  $('proyecto-nuevo').hidden = $('proyecto').value !== NUEVO;
  showSources([]);
  $('respuesta').textContent = '';
  $('documentos').replaceChildren();
  $('incompletos').hidden = true;
  shown = '';
  $('borradores').replaceChildren();
  $('pendientes').hidden = true;
  $('estado').textContent = $('estado-subir').textContent = '';
  if (!$('docs').hidden) loadDocs();
}
// Lo que está abierto es del grupo anterior: no se cambia de grupo si se perderían correcciones.
let lastGroup = ['', ''];
for (const id of ['proyecto', 'proyecto-nuevo']) $(id).addEventListener('change', () => {
  if (hasChanges() || documentChanged()) {
    const output = $(documentChanged() ? 'estado-corregir' : 'estado-revisar');
    [$('proyecto').value, $('proyecto-nuevo').value] = lastGroup;
    output.textContent = 'Antes de cambiar de grupo, guardá o cerrá este documento.';
    return;
  }
  closeDraft();
  closeDocument();
  lastGroup = [$('proyecto').value, $('proyecto-nuevo').value];
  projectChanged();
});

async function enter() {
  const me = await api('GET', '/api/v1/me');
  const options = me.projects.map(name => new Option(name, name));
  if (me.admin || (me.canWrite && !options.length)) options.push(new Option('Grupo nuevo…', NUEVO));
  $('proyecto').replaceChildren(...options);
  $('elegir-proyecto').hidden = options.length < 2 && me.projects.length === 1;
  $('proyecto-nuevo').hidden = $('proyecto').value !== NUEVO;
  lastGroup = [$('proyecto').value, ''];
  $('tab-ia').hidden = $('tab-uso').hidden = !me.admin;
  $('tab-docs').hidden = !me.canWrite;
  sessionStorage.setItem('clave', $('clave').value);
  $('entrar').hidden = true;
  $('app').hidden = false;
  return '';
}
$('entrar').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado-entrar'), enter);
});
$('clave').value = sessionStorage.getItem('clave') || '';
if ($('clave').value) run(null, $('estado-entrar'), enter);
</script>
</body>
</html>
`;
