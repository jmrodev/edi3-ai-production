# US-008: RAG genérico. Contrato HTTP de carga, búsqueda, pregunta, listado y borrado.

POST http://localhost:8000/api/v1/knowledge/documents
{ "tenantId": "tienda-demo", "documentId": "envios", "title": "Envíos", "content": "Mandamos paquetes a todo el país por correo." }
HTTP 201
[Asserts]
jsonpath "$.chunksIndexed" == 1
jsonpath "$.searchMode" matches /^(hybrid|keyword)$/

POST http://localhost:8000/api/v1/knowledge/documents
{ "tenantId": "tienda-demo", "documentId": "garantia", "title": "Garantía", "content": "Los productos tienen seis meses de garantía." }
HTTP 201

POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "tienda-demo", "query": "¿Qué garantia tienen los productos?", "limit": 1 }
HTTP 200
[Asserts]
jsonpath "$.results" count == 1
jsonpath "$.results[0].documentId" == "garantia"
jsonpath "$.results[0].score" > 0

POST http://localhost:8000/api/v1/ask
{ "tenantId": "tienda-demo", "question": "¿Cuánto dura la garantía?" }
HTTP 200
[Asserts]
jsonpath "$.latencyMs" >= 0

# Un proyecto sin documentos no inventa respuestas
POST http://localhost:8000/api/v1/ask
{ "tenantId": "proyecto-vacio", "question": "¿Cuánto dura la garantía?" }
HTTP 200
[Asserts]
jsonpath "$.found" == false
jsonpath "$.sources" count == 0

GET http://localhost:8000/api/v1/knowledge/documents?tenantId=tienda-demo
HTTP 200
[Asserts]
jsonpath "$.documents" count == 2

# Borrar desde otro proyecto no afecta al dueño del documento
DELETE http://localhost:8000/api/v1/knowledge/documents/envios?tenantId=proyecto-vacio
HTTP 404

DELETE http://localhost:8000/api/v1/knowledge/documents/envios?tenantId=tienda-demo
HTTP 204

# Validación en la frontera
POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "../admin", "query": "algo" }
HTTP 400

POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "tienda-demo", "query": "algo", "limit": 1000 }
HTTP 400

POST http://localhost:8000/api/v1/ask
{ "tenantId": "tienda-demo", "question": "algo", "model": "otro" }
HTTP 400

GET http://localhost:8000/api/v1/knowledge/documents
HTTP 400
