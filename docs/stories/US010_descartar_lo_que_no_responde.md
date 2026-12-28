# User Story: US-010 - Descartar lo que no responde

**Como** app que arma sus respuestas con los fragmentos del servicio,
**quiero** recibir solo los que tienen que ver con la pregunta,
**para** no mezclar información que no corresponde ni gastar de más.

## Criterios de aceptación

- **Dado** un saludo o un tema que no está en los documentos, **cuando** busco, **entonces** `results` vuelve vacío.
- **Dada** una pregunta que un documento responde, **entonces** ese documento sigue apareciendo aunque no comparta palabras.
- **Dado** que Gemini no responde, **entonces** se busca por palabras y el descarte es más permisivo.
- **Dado** un archivo de preguntas con su documento esperado, **cuando** corro `medir`, **entonces** veo cuántas acierta con y sin descarte.

## Decisiones

- No hay un límite fijo de similitud: cada modelo usa su escala. Cada fragmento se compara con una lista de preguntas de otros temas y cuenta cuánto se despega la pregunta real.
- No se usa otra llamada a la IA para filtrar: sumaría demora y costo a cada mensaje.
- Los documentos ya cargados no se vuelven a procesar.
