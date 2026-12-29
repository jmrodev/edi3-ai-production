# rag-enchufable

RAG genérico por HTTP: le cargás documentos, le hacés preguntas y responde citando de dónde sacó cada cosa. Se conecta a cualquier proyecto, en cualquier lenguaje: una web, una app, un bot de WhatsApp, un panel interno.

## Cómo funciona

1. **Subís documentos**: PDF, Word, texto, fotos o escaneados. El servicio saca el texto, vos lo corregís y recién al aprobarlo se usa. Después lo podés seguir corrigiendo.
2. **Llega una pregunta.** Busca los fragmentos relacionados de dos maneras y combina los resultados: por palabras (sin importar tildes ni plurales) y por significado ("precio" encuentra "arancel").
3. **La IA redacta la respuesta** solo con esos fragmentos. Si no alcanzan, contesta que no encontró la información.

Los documentos se separan en grupos (`tenantId`), por ejemplo `publicos` y `personal`. Cada app entra con su clave y ve solo los grupos que esa clave permite.

## Instalación

Para dejarlo en un servidor con Podman o Docker, seguí [`deploy/README.md`](deploy/README.md). Para correrlo directo necesitás Node 22, [pnpm](https://pnpm.io) y, para leer PDF, `poppler-utils` (`sudo apt install poppler-utils`).

```bash
pnpm install
cp .env.example .env
pnpm dev
```

Queda escuchando en `http://127.0.0.1:8000`. En `.env` configurá al menos un motor de IA:

- **Gemini:** completá `GEMINI_API_KEY`. Activa también la búsqueda por significado y la lectura de fotos y escaneados. Los documentos y las preguntas se envían a Google: con el uso gratuito, [Google puede usarlos para mejorar sus productos y pide no mandar datos personales ni confidenciales](https://ai.google.dev/gemini-api/terms). Para documentos del personal usá una clave con facturación activada.
- **Ollama, sin salir de tu máquina** (no lee fotos ni escaneados): dejá vacía la clave de Gemini, poné `EMBEDDINGS_PROVIDER=ollama` y descargá los modelos con `ollama pull qwen2.5:3b` y `ollama pull embeddinggemma`.

Sin ningún motor, la carga y la búsqueda por palabras funcionan igual; `/ask` avisa que no hay IA disponible.

### Con Docker

```bash
docker build -t rag-enchufable .
docker run -d -p 127.0.0.1:8000:8000 -v rag-datos:/app/data --env-file .env \
  -e HOST=0.0.0.0 -e SQLITE_DB_PATH=/app/data/rag.db rag-enchufable
```

Para usar Ollama desde el contenedor, `OLLAMA_URL` tiene que apuntar a la máquina anfitriona, no a `127.0.0.1`.

## Uso

Para subir, corregir y probar, abrí `http://localhost:8000/probar` en el navegador.

### Pedir solo los fragmentos

Es lo que necesita una app que arma su propia respuesta. Devuelve los textos relacionados con la pregunta, sin redactar nada:

```bash
curl -X POST http://localhost:8000/api/v1/knowledge/search \
  -H 'Content-Type: application/json' -H 'x-api-key: TU_CLAVE' \
  -d '{ "tenantId": "publicos", "query": "¿Cuánto sale la consulta?", "limit": 5 }'
```

```json
{
  "results": [
    {
      "documentId": "aranceles",
      "title": "Aranceles",
      "chunkIndex": 0,
      "content": "Consulta | 5000",
      "score": 0.0328,
      "matchedBy": ["keyword", "semantic"]
    }
  ],
  "searchMode": "hybrid"
}
```

Lo que no tiene que ver con la pregunta se descarta. Ante un "hola", o un tema que no está en los documentos, `results` vuelve vacío: tu app tiene que contemplarlo.

Cada búsqueda es sobre un grupo. Una app con acceso a dos grupos hace dos búsquedas.

### Subir un archivo por código

```bash
curl -X POST 'http://localhost:8000/api/v1/drafts?tenantId=publicos&filename=aranceles.pdf' \
  -H 'x-api-key: TU_CLAVE' -H 'Content-Type: application/octet-stream' --data-binary @aranceles.pdf
```

Responde enseguida con un `id` y lee el archivo en segundo plano. Cuando `status` es `ready`, se corrige con `PUT` y se aprueba con `POST .../approve`.

### Cargar texto y preguntar

Cargar un texto ya revisado (si existe, lo reemplaza):

```bash
curl -X POST http://localhost:8000/api/v1/knowledge/documents \
  -H 'Content-Type: application/json' -H 'x-api-key: TU_CLAVE' \
  -d '{
    "tenantId": "mi-tienda",
    "documentId": "devoluciones",
    "title": "Cambios y devoluciones",
    "content": "Se aceptan cambios dentro de los 30 días con el ticket."
  }'
```

Preguntar:

```bash
curl -X POST http://localhost:8000/api/v1/ask \
  -H 'Content-Type: application/json' -H 'x-api-key: TU_CLAVE' \
  -d '{ "tenantId": "mi-tienda", "question": "¿Hasta cuándo puedo cambiar algo?" }'
```

```json
{
  "answer": "Podés cambiarlo dentro de los 30 días, con el ticket.",
  "found": true,
  "sources": [
    {
      "documentId": "devoluciones",
      "title": "Cambios y devoluciones",
      "chunkIndex": 0,
      "content": "Se aceptan cambios dentro de los 30 días con el ticket."
    }
  ],
  "latencyMs": 900,
  "engineUsed": "gemini-3.5-flash-lite"
}
```

### Desde tu proyecto

No hace falta instalar ninguna librería:

```js
async function preguntar(question) {
  const res = await fetch(`${process.env.RAG_URL}/api/v1/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.RAG_API_KEY },
    body: JSON.stringify({ tenantId: 'mi-tienda', question })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message);
  if (data.ok === false) return 'El asistente no está disponible en este momento.';
  return data.answer;
}
```

Llamalo desde tu servidor. Si lo llamás desde el navegador, cualquiera puede ver la clave.

### Endpoints

| Método y ruta | Qué hace |
| --- | --- |
| `POST /api/v1/knowledge/documents` | Carga o reemplaza un documento |
| `GET /api/v1/knowledge/documents?tenantId=` | Lista los documentos de un proyecto |
| `GET`, `PUT` y `DELETE /api/v1/knowledge/documents/{documentId}?tenantId=` | Ve entero, corrige (`title` y `content`) o borra un documento |
| `POST /api/v1/knowledge/search` | Devuelve los fragmentos relacionados, sin IA generativa |
| `POST /api/v1/drafts?tenantId=&filename=` | Sube un archivo para revisar |
| `GET /api/v1/drafts?tenantId=` | Lista los archivos por revisar |
| `GET`, `PUT` y `DELETE /api/v1/drafts/{id}?tenantId=` | Ve, corrige o descarta uno |
| `GET /api/v1/drafts/{id}/file?tenantId=` | Descarga el original |
| `POST /api/v1/drafts/{id}/retry?tenantId=` | Vuelve a leer el archivo |
| `POST /api/v1/drafts/{id}/approve?tenantId=` | Empieza a usar el texto revisado (`&replace=true` pisa el que tenga el mismo título) |
| `POST /api/v1/ask` | Responde una pregunta con fuentes |
| `POST /api/v1/inbound-message` | Clasifica un mensaje entrante y sugiere una respuesta |
| `GET /probar` | Página para subir, corregir y preguntar desde el navegador |
| `GET /health` y `GET /metrics` | Estado y consumo |

`/ask` acepta además `instructions` (rol y tono), `conversationHistory` (para repreguntas), `noAnswerReply` (qué decir si no encuentra) y `limit` (cuántos fragmentos usar). `/api/v1/patient-message` sigue funcionando como alias de `inbound-message`.

El detalle de cada campo está en [`openapi.yaml`](openapi.yaml).

## Una clave para cada app

En `.env`:

```
API_KEYS=clave-maestra:*,clave-de-la-web:leer=publicos,clave-de-la-intranet:leer=publicos|personal,clave-de-rrhh:personal
```

Cada clave accede solo a los grupos que lista. Con `leer=` busca y pregunta, pero no puede subir, cambiar ni borrar, ni ver lo que falta revisar: usá esa para las apps. Sin `leer=` también administra los documentos de sus grupos, y con `*` entra a todos. Para generar una clave: `openssl rand -hex 24`. **Sin `API_KEYS`, el servicio queda abierto** a cualquiera que llegue a él: no lo publiques en internet así.

## Ver qué se pregunta y poner topes

En `/probar`, con una clave que entre a todos los grupos (`*`), la pestaña **Uso** muestra:

- **Las preguntas que no encontraron nada**, que dicen qué documentos faltan, y también todas las demás.
- **Cada clave**: consultas y gasto de hoy y del mes. Ahí mismo le ponés un nombre y, si querés, un tope de consultas por día, de dólares por mes o los dos. Se aplica enseguida, sin reiniciar. De entrada no hay topes.

Al llegar a un tope, la clave recibe `429` con `"error": "LIMIT_REACHED"` y las demás siguen andando: tu app tiene que contemplarlo. Se renueva a la medianoche o el día 1, hora de Argentina (`TZ` la cambia). El tope de dinero frena las consultas y las cargas, pero nunca guardar una corrección. Los pedidos que ya estaban en curso terminan, así que puede pasarse por poco.

El gasto se calcula con los tokens que informa Gemini y sus precios de lista, que están en `src/services/usage.ts` y hay que actualizar si Google los cambia. Con una clave gratuita es solo una referencia. Lo que tu app gaste por su cuenta, sin pasar por este servicio, no se ve. Si cambiás la clave de una app cuenta como una nueva: volvé a ponerle el tope.

**Qué se guarda de cada pregunta:** el texto, la fecha, la clave, el grupo y qué documentos encontró. No se guardan la respuesta, el historial ni el teléfono. Antes de guardar se tapan números largos, correos, enlaces y nombres, pero un nombre en minúscula o al comienzo de la frase puede quedar. Se borran solas a los 30 días (`QUERY_LOG_DAYS`; con `0` no se guarda ninguna) y no entran en las copias de seguridad.

Por código: `GET /api/v1/admin/usage`, `PUT /api/v1/admin/usage/{app}`, `GET` y `DELETE /api/v1/admin/queries`.

## Cambiar la clave y el modelo sin reiniciar

Con una clave de API que tenga acceso a todos los proyectos (`*`), tu aplicación puede ver y cambiar la clave y el modelo de Gemini:

```bash
curl -H "x-api-key: $CLAVE_MAESTRA" http://localhost:8000/api/v1/admin/ai                        # ver
curl -X PUT -H "x-api-key: $CLAVE_MAESTRA" -H 'content-type: application/json' \
  -d '{"model":"gemini-3.8-flash"}' http://localhost:8000/api/v1/admin/ai                        # cambiar (también "apiKey")
curl -X DELETE -H "x-api-key: $CLAVE_MAESTRA" http://localhost:8000/api/v1/admin/ai              # volver al .env
```

Lo mismo se puede hacer desde la página `/probar`, en la pestaña **Configurar IA**.

Vale para todos los proyectos. La clave se comprueba contra Google, se guarda en la base (sin cifrar, igual que en el `.env`: cuidá las copias de seguridad) y nunca se devuelve.

## Configuración

| Variable | Por defecto | Para qué |
| --- | --- | --- |
| `PORT`, `HOST` | `8000`, `0.0.0.0` | Dónde escucha |
| `SQLITE_DB_PATH` | en memoria | Archivo de la base. Sin esto, los documentos se pierden al reiniciar. Se copia sola una vez por día: [copia de seguridad](deploy/README.md#copia-de-seguridad) |
| `API_KEYS` | vacío | Claves y sus proyectos |
| `GEMINI_API_KEY` | vacío | Activa Gemini |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Primer modelo de Gemini que se prueba |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Dónde está Ollama |
| `OLLAMA_MODEL` | `qwen2.5:3b` | Modelo que redacta con Ollama |
| `EMBEDDINGS_PROVIDER` | `gemini` si hay clave, si no `none` | Búsqueda por significado: `gemini`, `ollama` o `none` |
| `OLLAMA_EMBEDDING_MODEL` | `embeddinggemma` | Modelo de búsqueda con Ollama |
| `MIN_RELEVANCE` | `1` | Cuánto tiene que ver un fragmento con la pregunta para devolverlo. Más bajo deja pasar más; `0` no descarta nada |
| `QUERY_LOG_DAYS` | `30` | Días que se guardan las preguntas. `0` no guarda ninguna |
| `RATE_LIMIT_MAX` | `120` | Pedidos por minuto de cada clave, o de cada IP si no hay clave |

`.env.example` ya trae valores para empezar.

## Medir si encuentra lo correcto

Con documentos y preguntas inventados de un jardín, sin tocar los tuyos:

```bash
docker exec rag-enchufable node dist/medir.js     # o podman exec
```

Con tus documentos, armá un `preguntas.json` con el `documentId` que responde cada una. Las que no tienen respuesta van con la lista vacía:

```json
[
  { "pregunta": "¿A qué hora entran?", "documentos": ["horarios"] },
  { "pregunta": "hola", "documentos": [] }
]
```

```bash
docker exec -i rag-enchufable node dist/medir.js publicos < preguntas.json
```

Muestra qué encontró en cada pregunta y un resumen con y sin descarte. Si descarta respuestas correctas, bajá `MIN_RELEVANCE`; si deja pasar cosas que no van, subilo. Cada pregunta hace una consulta al motor de búsqueda por significado. Con el uso gratuito de Gemini se agota el límite por minuto: el comando espera y sigue, y mientras tanto el servicio busca solo por palabras.

## Despliegue automático

Cada cambio en `main` publica una imagen para ARM64 y x86, y el servidor la toma solo. La instalación está en [`deploy/README.md`](deploy/README.md).

## Límites

- Archivos de hasta 14 MB y 200 páginas. Los Word antiguos (`.doc`) hay que guardarlos como `.docx`. De un Word no se leen las imágenes que tenga adentro.
- Los archivos se leen de a uno. Un escaneado largo puede tardar varios minutos.
- Al aprobar un archivo se borra el original y queda solo el texto.
- Un texto revisado admite hasta 500.000 caracteres; uno cargado directo por API, 50.000.
- Está pensado para miles de fragmentos por proyecto. Para millones conviene una base vectorial dedicada.
- Si Gemini no responde al cargar o corregir un documento, o si cambiás el motor de búsqueda por significado, ese documento se encuentra solo por palabras hasta que se completa solo. Se respeta la espera que pide Google y, si sigue fallando, se reintenta cada vez más espaciado, hasta cada 10 minutos. `/probar` muestra cuáles faltan.

- El descarte reconoce saludos y otros temas. Una pregunta del mismo tema que tus documentos no contestan puede traer fragmentos parecidos: ahí decide la IA que redacta.

## Desarrollo

```bash
pnpm typecheck
pnpm test
```

Los tests usan un Ollama simulado ([`tests/support/fake-ollama.mjs`](tests/support/fake-ollama.mjs)): comprueban el servicio, no la calidad de las respuestas de un modelo real. Los contratos HTTP están en `tests/*.hurl`.

## Origen

Nació como proyecto integrador de Inteligencia Artificial de EDI 3 (TECDA). Los apuntes y las historias de usuario están en [`docs/`](docs/).
