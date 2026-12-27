# User Story: US-008 - RAG genérico para cualquier proyecto

**Como** desarrollador de cualquier aplicación,
**quiero** cargar mis documentos y hacer preguntas por HTTP,
**para** sumar respuestas con fuentes sin programar un RAG en cada proyecto.

## Criterios de aceptación

- **Dado** un proyecto con varios documentos, **cuando** busco algo, **entonces** recibo los fragmentos relacionados con la consulta y no los primeros cargados.
- **Dado** un motor de embeddings, **cuando** busco "precio", **entonces** encuentro un documento que habla de "arancel". Si el motor falla, la búsqueda sigue por palabras.
- **Dado** que los documentos responden la pregunta, **cuando** la envío a `/api/v1/ask`, **entonces** recibo la respuesta y las fuentes usadas.
- **Dado** que los documentos no la responden, **entonces** recibo `found: false` y no una respuesta inventada.
- **Dado** `API_KEYS` configurado, **cuando** uso una clave en un proyecto ajeno, **entonces** recibo 403.
