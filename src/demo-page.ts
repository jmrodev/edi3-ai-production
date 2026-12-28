/** Página de prueba en /probar: carga documentos y hace preguntas con la clave que escribe quien la usa. */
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
<title>Probar rag-enchufable</title>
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
  #admin { margin-top: 2.5rem; }
  #admin summary { font-size: 1.1rem; font-weight: 600; }
  #volver { margin-left: .5rem; background: #5a6662; }
  #respuesta { white-space: pre-wrap; }
  details { margin: .5rem 0; }
  details p { white-space: pre-wrap; margin: .25rem 0 0 1rem; }
</style>
</head>
<body>
<h1>Probar rag-enchufable</h1>
<label for="clave">Clave de acceso</label>
<input id="clave" type="password" autocomplete="off">
<label for="proyecto">Proyecto</label>
<input id="proyecto" value="prueba" pattern="[a-z0-9_\\-]{2,64}">

<h2>Preguntar</h2>
<form id="preguntar">
  <label for="pregunta">Pregunta</label>
  <input id="pregunta" required maxlength="2000">
  <button>Preguntar</button>
</form>
<div aria-live="polite"><p id="respuesta"></p><div id="fuentes"></div></div>

<h2>Cargar un documento</h2>
<form id="cargar">
  <label for="titulo">Título</label>
  <input id="titulo" required minlength="3" maxlength="200">
  <label for="contenido">Texto</label>
  <textarea id="contenido" required minlength="10" maxlength="50000"></textarea>
  <button>Cargar</button>
</form>
<p id="estado" aria-live="polite"></p>

<h2>Documentos cargados</h2>
<button id="listar" type="button">Actualizar lista</button>
<ul id="documentos"></ul>

<details id="admin">
  <summary>Modelo y clave de Gemini (administrador)</summary>
  <form id="entrar">
    <label for="clave-admin">Clave de administrador</label>
    <input id="clave-admin" type="password" autocomplete="off" required>
    <button>Entrar</button>
  </form>
  <form id="ajustes" hidden>
    <p id="clave-actual"></p>
    <label for="clave-gemini">Clave nueva de Gemini (vacío: se deja la actual)</label>
    <input id="clave-gemini" type="password" autocomplete="off" spellcheck="false">
    <label for="modelo">Modelo que responde</label>
    <select id="modelo"></select>
    <p><a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noopener noreferrer">Ver qué modelos son gratis y cuánto cuestan (Google, en inglés)</a></p>
    <button>Guardar</button>
    <button id="volver" type="button">Volver a la del servidor</button>
  </form>
  <p id="estado-admin" aria-live="polite"></p>
</details>

<script>
const $ = id => document.getElementById(id);
$('clave').value = sessionStorage.getItem('clave') || '';
$('clave').addEventListener('change', () => sessionStorage.setItem('clave', $('clave').value));

async function api(method, path, body, key = $('clave').value) {
  const headers = { 'x-api-key': key };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data.message);
  return data;
}

async function run(button, output, task) {
  button.disabled = true;
  output.textContent = 'Un momento…';
  try { output.textContent = await task(); } catch (err) { output.textContent = 'No se pudo: ' + err.message; }
  button.disabled = false;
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
    const tenantId = $('proyecto').value, question = $('pregunta').value;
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
    const data = await api('POST', '/api/v1/knowledge/documents', {
      tenantId: $('proyecto').value, documentId: toId(title), title, content: $('contenido').value
    });
    event.target.reset();
    await list();
    return 'Cargado en ' + data.chunksIndexed + (data.chunksIndexed === 1 ? ' fragmento.' : ' fragmentos.');
  });
});

async function list() {
  const { documents } = await api('GET', '/api/v1/knowledge/documents?tenantId=' + encodeURIComponent($('proyecto').value));
  $('documentos').replaceChildren(...documents.map(doc => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    item.textContent = doc.title;
    remove.textContent = 'Borrar';
    remove.setAttribute('aria-label', 'Borrar ' + doc.title);
    remove.addEventListener('click', () => run(remove, $('estado'), async () => {
      await api('DELETE', '/api/v1/knowledge/documents/' + doc.documentId + '?tenantId=' + encodeURIComponent($('proyecto').value));
      await list();
      return 'Borrado: ' + doc.title;
    }));
    item.append(remove);
    return item;
  }));
  return documents.length ? '' : 'Todavía no hay documentos en este proyecto.';
}
$('listar').addEventListener('click', () => run($('listar'), $('estado'), list));

const admin = (method, body) => api(method, '/api/v1/admin/ai', body, $('clave-admin').value);
let current;

function showSettings(data) {
  current = data;
  $('ajustes').hidden = false;
  $('clave-actual').textContent = data.keyConfigured
    ? 'Hay una clave cargada, termina en ' + data.keyHint + (data.keySource === 'env' ? ' (la del servidor).' : ' (cargada desde esta pantalla).')
    : 'Todavía no hay una clave de Gemini.';
  // El modelo en uso aparece aunque la lista no se haya podido traer.
  const models = [...new Set([data.model, ...data.models])];
  $('modelo').replaceChildren(...models.map(name => new Option(name, name, false, name === data.model)));
  return data.problem || '';
}

$('entrar').addEventListener('submit', event => {
  event.preventDefault();
  $('ajustes').hidden = true;
  run(event.submitter, $('estado-admin'), async () => showSettings(await admin('GET')));
});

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
  return 'Se volvió a la clave y el modelo del servidor.';
}));
</script>
</body>
</html>
`;
