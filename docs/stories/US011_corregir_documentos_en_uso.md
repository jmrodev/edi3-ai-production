# User Story: US-011 - Corregir documentos en uso

**Como** responsable de los documentos de una organización,
**quiero** ver y corregir un documento que ya está aprobado,
**para** cambiar un horario o un precio sin tener que cargarlo de nuevo.

## Criterios de aceptación

- **Dado** un documento en uso, **cuando** lo abro, **entonces** veo su texto completo.
- **Dado** un texto corregido, **cuando** lo guardo, **entonces** las búsquedas usan enseguida el texto nuevo y ya no el anterior.
- **Dado** un título que ya tiene otro documento del grupo, **cuando** guardo, **entonces** recibo 409 y no se pisa ninguno.
- **Dado** un documento al que le cambié el título, **cuando** cargo otro con el título viejo, **entonces** quedan los dos.
- **Dada** una clave con `leer=`, **cuando** intenta corregir, **entonces** recibe 403.
- **Dado** que Gemini no respondió al cargar o corregir, **cuando** vuelve, **entonces** la búsqueda por significado de ese documento se completa sola, y mientras tanto la pantalla lo avisa.
- **Dado** un 429 con una espera indicada, **entonces** no se le pide nada a Gemini hasta que pase, y después se reintenta sin que nadie haga nada.
- **Dado** un documento más largo que el límite por minuto, **entonces** se completa por partes, sin repetir lo que ya entró.

## Decisiones

- Con el cupo del día agotado, Google también puede pedir una espera de segundos. Por eso, si sigue fallando, la espera se duplica hasta 10 minutos.
- Un rechazo definitivo (400, 403) no se reintenta hasta cambiar la clave o reiniciar.

- El `documentId` no cambia al corregir el título: las apps pueden tenerlo guardado.
- "Ya existe" se decide por el título actual, no por el `documentId`, que queda con el título original.
- Una clave `leer=` puede ver el texto completo: ya podía leerlo de a fragmentos con la búsqueda.
