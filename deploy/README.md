# Despliegue

- [Con Podman](#con-podman), por ejemplo en una PC con 1 CPU y 3 GB.
- [Con Docker](#con-docker)

En los dos casos la imagen es la misma, para x86 y ARM64. Para cualquiera de los dos: si las apps están en otra máquina, poné adelante un proxy con HTTPS (Caddy, Nginx o Tailscale). Sin HTTPS, las claves viajan a la vista de quien esté en la red.

## Con Podman

Usa Podman 4.4 o más nuevo, sin root. Usa hasta 512 MB de memoria.

1. Creá el archivo de claves. `clave-maestra` es para administrar; hacé una clave con `leer=` para cada app:

   ```bash
   mkdir -p ~/.config/containers/systemd
   install -m 600 /dev/null ~/.config/rag-enchufable.env
   cat > ~/.config/rag-enchufable.env <<FIN
   API_KEYS=$(openssl rand -hex 24):*,$(openssl rand -hex 24):leer=publicos,$(openssl rand -hex 24):leer=publicos|personal
   GEMINI_API_KEY=
   FIN
   ```

   La clave de Gemini se puede completar ahí o después, desde la pantalla. No pongas comillas en este archivo.

2. Instalá el servicio y arrancalo:

   ```bash
   curl -fL -o ~/.config/containers/systemd/rag-enchufable.container \
     https://raw.githubusercontent.com/jmrodev/rag-server/main/deploy/podman/rag-enchufable.container
   systemctl --user daemon-reload
   systemctl --user start rag-enchufable
   loginctl enable-linger   # para que arranque con la PC, sin iniciar sesión
   ```

3. Abrí `http://localhost:8083/probar` y entrá con la primera clave de `API_KEYS`.

Escucha solo dentro de la PC. Para abrirlo a la red, cambiá `PublishPort` en el archivo del servicio.

| Para | Comando |
| --- | --- |
| Ver si anda | `systemctl --user status rag-enchufable` |
| Ver los mensajes | `podman logs -f rag-enchufable` |
| Aplicar cambios de claves | `systemctl --user restart rag-enchufable` |
| Aplicar cambios del servicio | `systemctl --user daemon-reload`, y después reiniciar |
| Actualizar ahora | `podman auto-update` |
| Actualizar solo, una vez por día | `systemctl --user enable --now podman-auto-update.timer` |

Si una versión nueva no responde, `podman auto-update` vuelve a la anterior.

La copia de seguridad es la misma de [más abajo](#copia-de-seguridad), con `podman` en lugar de `docker`.

## Con Docker

Cada cambio en `main` publica `ghcr.io/jmrodev/rag-enchufable` (`.github/workflows/publish.yml`). El servidor revisa cada 5 minutos si hay una imagen nueva y la pone a andar. Si no responde, vuelve a la anterior.

El servidor busca la imagen y GitHub nunca entra al servidor, así que este repositorio público no necesita guardar ninguna clave de acceso.

### Instalación

Hace falta Docker con Compose. En una carpeta propia, por ejemplo `~/server/rag-enchufable`:

1. Copiá `docker-compose.yml` y `update.sh` de esta carpeta.
2. Creá `.env` con permisos `600`. Lo único obligatorio es `API_KEYS`; el resto está en [`.env.example`](../.env.example). `RAG_PORT` cambia el puerto, que es `8083` si no se indica.
3. Corré `./update.sh`.
4. Agregá a `crontab -e`:

   ```
   */5 * * * * $HOME/server/rag-enchufable/update.sh >> $HOME/server/rag-enchufable/update.log 2>&1
   ```

Los cambios en `docker-compose.yml` y `update.sh` no se copian solos: hay que volver a copiarlos.

Después de editar `.env`, aplicalo con `docker compose up -d --pull never`.

## Copia de seguridad

La copia incluye los documentos, los archivos por revisar y la clave de Gemini si la cargaste desde la pantalla: guardala en un lugar privado.

Los documentos están en el volumen `rag-datos`. Para sacar una copia sin apagar el servicio:

```bash
docker exec rag-enchufable node -e "require('better-sqlite3')('/app/data/rag.db').backup('/app/data/copia.db')"
docker cp rag-enchufable:/app/data/copia.db .
```
