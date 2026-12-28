/** Página en /probar: con una sola clave se pregunta, se cargan documentos y, si es de administrador, se configura la IA. */
export const DEMO_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'"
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
  li button { margin: 0 0 0 .5rem; padding: .1rem .5rem; background: #8a2f2f; }
  summary { cursor: pointer; }
  #volver { margin-left: .5rem; background: #5a6662; }
  #respuesta { white-space: pre-wrap; }
  details { margin: .5rem 0; }
  details p { white-space: pre-wrap; margin: .25rem 0 0 1rem; }
  nav { display: flex; gap: .25rem; border-bottom: 1px solid #7d8a86; margin: 1rem 0; }
  nav button { margin: 0; background: none; color: #1f5f4f; border-radius: 4px 4px 0 0; }
  nav button[aria-pressed="true"] { background: #1f5f4f; color: #fff; }
  ol { padding-left: 1.25rem; }
  .secundario { background: #5a6662; }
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
    <label for="proyecto">Proyecto</label>
    <select id="proyecto"></select>
    <input id="proyecto-nuevo" aria-label="Nombre del proyecto nuevo" placeholder="nombre-del-proyecto" pattern="[a-z0-9_\\-]{2,64}" hidden>
  </div>
  <nav aria-label="Secciones">
    <button type="button" data-tab="preguntas" aria-pressed="true">Preguntar</button>
    <button type="button" data-tab="docs" aria-pressed="false">Documentos</button>
    <button type="button" data-tab="ia" id="tab-ia" aria-pressed="false" hidden>Configurar IA</button>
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
    <ul id="documentos"></ul>
    <p id="estado" aria-live="polite"></p>
    <h2>Agregar un documento</h2>
    <form id="cargar">
      <label for="titulo">Título</label>
      <input id="titulo" required minlength="3" maxlength="200">
      <label for="contenido">Texto</label>
      <textarea id="contenido" required minlength="10" maxlength="50000"></textarea>
      <button>Agregar</button>
    </form>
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
</div>

<script>
const $ = id => document.getElementById(id);
const NUEVO = '+';
const tenant = () => $('proyecto').value === NUEVO ? $('proyecto-nuevo').value.trim() : $('proyecto').value;

async function api(method, path, body) {
  const headers = { 'x-api-key': $('clave').value };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data.message);
  return data;
}

async function run(button, output, task) {
  if (button) button.disabled = true;
  output.textContent = 'Un momento…';
  try { output.textContent = await task(); } catch (err) { output.textContent = 'No se pudo: ' + err.message; }
  if (button) button.disabled = false;
}

// Mismo título = mismo documento: volver a cargarlo lo reemplaza.
const toId = title => title.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64).padEnd(2, '-');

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
    return 'No hay un motor de IA disponible. Estos son los fragmentos que encontró la búsqueda:';
  });
});

$('cargar').addEventListener('submit', event => {
  event.preventDefault();
  run(event.submitter, $('estado'), async () => {
    const title = $('titulo').value;
    await api('POST', '/api/v1/knowledge/documents', {
      tenantId: tenant(), documentId: toId(title), title, content: $('contenido').value
    });
    event.target.reset();
    await list();
    return 'Documento agregado.';
  });
});

async function list() {
  const { documents } = await api('GET', '/api/v1/knowledge/documents?tenantId=' + encodeURIComponent(tenant()));
  $('documentos').replaceChildren(...documents.map(doc => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    item.textContent = doc.title;
    remove.textContent = 'Borrar';
    remove.setAttribute('aria-label', 'Borrar ' + doc.title);
    remove.addEventListener('click', () => run(remove, $('estado'), async () => {
      await api('DELETE', '/api/v1/knowledge/documents/' + doc.documentId + '?tenantId=' + encodeURIComponent(tenant()));
      await list();
      return 'Borrado: ' + doc.title;
    }));
    item.append(remove);
    return item;
  }));
  return documents.length ? '' : 'Todavía no hay documentos en este proyecto.';
}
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

function show(tab) {
  for (const button of document.querySelectorAll('nav button')) {
    const active = button.dataset.tab === tab;
    button.setAttribute('aria-pressed', active);
    $(button.dataset.tab).hidden = !active;
  }
  if (tab === 'docs') run(null, $('estado'), list);
  if (tab === 'ia') run(null, $('estado-admin'), async () => showSettings(await admin('GET')));
}
for (const button of document.querySelectorAll('nav button')) button.addEventListener('click', () => show(button.dataset.tab));

function projectChanged() {
  $('proyecto-nuevo').hidden = $('proyecto').value !== NUEVO;
  showSources([]);
  $('respuesta').textContent = '';
  $('documentos').replaceChildren();
  if (!$('docs').hidden && tenant()) run(null, $('estado'), list);
}
$('proyecto').addEventListener('change', projectChanged);
$('proyecto-nuevo').addEventListener('change', projectChanged);

async function enter() {
  const me = await api('GET', '/api/v1/me');
  const options = me.projects.map(name => new Option(name, name));
  if (me.admin || !options.length) options.push(new Option('Proyecto nuevo…', NUEVO));
  $('proyecto').replaceChildren(...options);
  $('elegir-proyecto').hidden = options.length < 2 && me.projects.length === 1;
  $('proyecto-nuevo').hidden = $('proyecto').value !== NUEVO;
  $('tab-ia').hidden = !me.admin;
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
