# User Story: US-009 - Archivos con revisión, grupos y claves para apps

**Como** responsable de los documentos de una organización,
**quiero** subir archivos, corregir el texto que se les saca y decidir qué app ve cada grupo,
**para** que varias aplicaciones consulten el mismo servicio sin ver lo que no les corresponde.

## Criterios de aceptación

- **Dado** un PDF, un Word, un texto, una foto o un escaneado, **cuando** lo subo, **entonces** queda como borrador con el texto extraído y no aparece en ninguna búsqueda.
- **Dado** un PDF con páginas de texto y páginas escaneadas, **entonces** solo las escaneadas se envían a Gemini.
- **Dado** un borrador, **cuando** lo corrijo y lo apruebo, **entonces** se busca sobre el texto corregido y se borra el original.
- **Dado** un documento en uso con el mismo título, **cuando** apruebo otro, **entonces** no se reemplaza sin confirmarlo.
- **Dado** que Gemini no puede leer una página, **entonces** el borrador dice cuál falta y se puede reintentar.
- **Dada** una clave con `leer=publicos`, **cuando** pide fragmentos de `personal`, sube, borra o mira borradores, **entonces** recibe 403.
- **Dada** una PC con 1 CPU y 3 GB, **entonces** los archivos se leen de a uno y el servicio no pasa de 512 MB.

## Decisiones

- El grupo es el `tenantId` que ya existía: no hay un segundo mecanismo de separación.
- La lectura va en segundo plano y en cola de a uno. Poppler corre en un proceso aparte, así un PDF dañado no tira el servicio.
- Lo que se transcribe de una imagen se marca para comparar con el original: puede tener errores en números y nombres.
