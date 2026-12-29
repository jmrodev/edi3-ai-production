# User Story: US-013 - Uso, preguntas y tope por clave

**Como** responsable de un servicio que consultan varias apps,
**quiero** ver qué se pregunta, qué no se encuentra y cuánto gasta cada clave, y poder ponerle un tope,
**para** saber qué documentos faltan y que ninguna app gaste de más.

## Criterios de aceptación

- **Dada** una consulta, **entonces** se suma a la clave que la hizo con los tokens que informó Gemini, y sigue ahí después de reiniciar.
- **Dada** una clave en su tope por día o por mes, **cuando** consulta, **entonces** recibe 429 `LIMIT_REACHED` y las demás siguen andando.
- **Dada** una clave en su tope por mes, **cuando** guarda una corrección, **entonces** se guarda.
- **Dada** una pregunta sin resultados, **entonces** aparece entre las que no encontraron nada. Un saludo no aparece.
- **Dada** una pregunta con teléfono, documento, correo o nombre, **entonces** se guarda tapada.
- **Dada** una pregunta de hace 30 días, **entonces** ya no está, ni en las copias de seguridad.
- **Dada** una clave sin acceso a todos los grupos, **cuando** pide el uso o las preguntas, **entonces** recibe 403.
- **Dado** que no se puede anotar, **entonces** igual se responde.
- **Dada** una clave que pasa el límite por minuto, **entonces** no frena a las demás.

## Decisiones

- Los nombres y topes se ponen en la pantalla y no en `API_KEYS`: no hay que tocar cada servidor.
- Sin topes de entrada: actualizar no puede cortar una app que anda.
- Las preguntas van en `consultas.db`, aparte de los documentos, para que no entren en las copias. Los números de uso y los topes sí entran.
- Tapar nombres es aproximado. Por eso además hay plazo de borrado, y se puede apagar.
- Un modelo sin precio conocido se cuenta como el más caro.
- El límite por minuto no estaba funcionando: el plugin se cargaba después de las rutas. Ahora se aplica a todas menos `/health`.
