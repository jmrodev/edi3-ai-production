# US-009: subir un archivo, revisar el texto y recién ahí usarlo.

POST http://localhost:8000/api/v1/drafts?tenantId=borradores-demo&filename=visitas.txt
Content-Type: application/octet-stream
```
El horario de visitas es de 16 a 18.
```
HTTP 202
[Captures]
id: jsonpath "$.id"
[Asserts]
jsonpath "$.title" == "visitas"

GET http://localhost:8000/api/v1/drafts/{{id}}?tenantId=borradores-demo
[Options]
retry: 10
retry-interval: 200
HTTP 200
[Asserts]
jsonpath "$.status" == "ready"
jsonpath "$.content" contains "16 a 18"

# Sin aprobar no aparece en las búsquedas
POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "borradores-demo", "query": "visitas" }
HTTP 200
[Asserts]
jsonpath "$.results" count == 0

PUT http://localhost:8000/api/v1/drafts/{{id}}?tenantId=borradores-demo
{ "title": "Visitas", "content": "El horario de visitas es de 15 a 18." }
HTTP 200

# Otro grupo no lo puede ver ni aprobar
GET http://localhost:8000/api/v1/drafts/{{id}}?tenantId=proyecto-vacio
HTTP 404

POST http://localhost:8000/api/v1/drafts/{{id}}/approve?tenantId=proyecto-vacio
HTTP 404

POST http://localhost:8000/api/v1/drafts/{{id}}/approve?tenantId=borradores-demo
HTTP 201
[Asserts]
jsonpath "$.documentId" == "visitas"

POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "borradores-demo", "query": "visitas" }
HTTP 200
[Asserts]
jsonpath "$.results[0].content" contains "15 a 18"

# US-011: un documento en uso se ve entero y se corrige
GET http://localhost:8000/api/v1/knowledge/documents/visitas?tenantId=borradores-demo
HTTP 200
[Asserts]
jsonpath "$.title" == "Visitas"
jsonpath "$.content" contains "15 a 18"

PUT http://localhost:8000/api/v1/knowledge/documents/visitas?tenantId=borradores-demo
{ "title": "Visitas", "content": "El horario de visitas es de 14 a 18." }
HTTP 200
[Asserts]
jsonpath "$.documentId" == "visitas"

POST http://localhost:8000/api/v1/knowledge/search
{ "tenantId": "borradores-demo", "query": "visitas" }
HTTP 200
[Asserts]
jsonpath "$.results" count == 1
jsonpath "$.results[0].content" contains "14 a 18"

PUT http://localhost:8000/api/v1/knowledge/documents/visitas?tenantId=proyecto-vacio
{ "title": "Visitas", "content": "Texto de otro grupo." }
HTTP 404

PUT http://localhost:8000/api/v1/knowledge/documents/visitas?tenantId=borradores-demo
{ "title": "Visitas", "content": "Texto válido.", "tenantId": "otro" }
HTTP 400

# Validación en la frontera
POST http://localhost:8000/api/v1/drafts?tenantId=borradores-demo&filename=programa.exe
Content-Type: application/octet-stream
```
MZ
```
HTTP 415

POST http://localhost:8000/api/v1/drafts?tenantId=borradores-demo
Content-Type: application/octet-stream
```
sin nombre
```
HTTP 400

GET http://localhost:8000/api/v1/drafts/../admin?tenantId=borradores-demo
HTTP 404
