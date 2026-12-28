# User Story: US-012 - Copia de seguridad automática

**Como** responsable de los documentos de una organización,
**quiero** que la base se copie sola y poder volver a una copia,
**para** no perder las correcciones si algo se rompe o se borra.

## Criterios de aceptación

- **Dado** el servicio andando, **cuando** empieza un día, **entonces** hace una copia sin dejar de responder, y quedan las últimas 7.
- **Dado** que una copia falla, **entonces** no se borra ninguna anterior, queda anotado en los mensajes y se reintenta a la hora.
- **Dada** una copia, **cuando** la restauro y reinicio, **entonces** el servicio usa esos documentos, y lo que había queda guardado.
- **Dado** un archivo dañado o de otra cosa, **cuando** intento restaurarlo, **entonces** se rechaza y no cambia nada.
- **Dada** una base dañada que no deja arrancar el servicio, **entonces** igual se puede restaurar.
- **Dada** otra computadora con acceso por ssh, **entonces** puede traer una copia por día y avisa si pasan 3 días sin ninguna.

## Decisiones

- La copia la hace el propio servicio y no cron: así llega con la actualización, igual en Docker y en Podman, sin tocar cada servidor.
- La otra computadora viene a buscarla: el servidor no guarda llaves para entrar a ningún lado, y no se manda nada a servicios externos.
- No hay forma de bajarla por la API: la copia incluye la clave de Gemini.
- La restauración se aplica al arrancar, antes de abrir la base: cambiar el archivo con el servicio andando lo dañaría.
