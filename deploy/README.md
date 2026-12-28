# Despliegue

- [Con Podman](#con-podman), por ejemplo en una PC con 1 CPU y 3 GB.
- [Con Docker](#con-docker)

En los dos casos la imagen es la misma, para x86 y ARM64. Para cualquiera de los dos: si las apps están en otra máquina, poné adelante un proxy con HTTPS (Caddy, Nginx o Tailscale). Sin HTTPS, las claves viajan a la vista de quien esté en la red.

## Con Podman

Hace falta Podman 4.4 o más nuevo y un procesador de 64 bits; anda también en los viejos, como un Celeron 430. Corre sin root y usa hasta 512 MB de memoria. Entrá a la PC con tu usuario (directo o por `ssh`), no con `su` ni como root.

En Debian, asegurate de tener lo que se usa abajo:

```bash
sudo apt install curl openssl uidmap passt dbus-user-session
```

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

3. Comprobá que responde, desde la misma PC: `curl http://localhost:8083/health`

4. Abrí la pantalla. El servicio escucha solo dentro de la PC, así que si no tiene monitor hacé un túnel desde tu computadora y dejá esa ventana abierta:

   ```bash
   ssh -L 8083:localhost:8083 usuario@nombre-del-servidor
   ```

   Después entrá en `http://localhost:8083/probar` con la primera clave de `API_KEYS`.

### Conectar una app

| Dónde corre la app | Qué cambiar en el archivo del servicio | Dirección del RAG |
| --- | --- | --- |
| En la misma PC, sin contenedor | Nada | `http://localhost:8083` |
| En otro contenedor de la misma PC | Agregar `Network=NOMBRE` debajo de `PublishPort` | `http://rag-enchufable:8000` |
| En otra máquina | `PublishPort=8083:8000` | `http://IP-DE-LA-PC:8083` |

Entre contenedores el puerto es `8000`, no `8083`. `NOMBRE` es la red de la app: se ve con `podman network ls`. Tiene que ser una red creada con `podman network create`, porque en la red por defecto los contenedores no se encuentran por nombre. Los dos contenedores tienen que ser del mismo usuario. Si esa red es `--internal` no tiene salida a internet y el RAG no llega a Gemini: agregá otra línea `Network=` con una red común.

Después: `systemctl --user daemon-reload && systemctl --user restart rag-enchufable`.


| Para | Comando |
| --- | --- |
| Ver si anda | `systemctl --user status rag-enchufable` |
| Ver los mensajes | `podman logs -f rag-enchufable` |
| Aplicar cambios de claves | `systemctl --user restart rag-enchufable` |
| Aplicar cambios del servicio | `systemctl --user daemon-reload`, y después reiniciar |
| Actualizar ahora | `podman auto-update` |
| Actualizar solo, una vez por día | `systemctl --user enable --now podman-auto-update.timer` |

Si una versión nueva no responde, `podman auto-update` vuelve a la anterior.

La copia de seguridad se hace sola: [cómo guardarla en otra computadora y cómo restaurarla](#copia-de-seguridad).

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

El servicio hace solo una copia por día y guarda las últimas 7, con Docker y con Podman, sin configurar nada. Quedan en la carpeta `copias` del volumen `rag-datos`, con la fecha en el nombre (en hora UTC).

Esas copias sirven si se borró o se cambió algo por error. **Si se rompe el disco, se pierden con todo lo demás**: por eso conviene [llevarlas a otra computadora](#llevarla-a-otra-computadora).

Cada copia incluye los documentos, los archivos por revisar y la clave de Gemini si la cargaste desde la pantalla: guardala en un lugar privado. No incluye las preguntas anotadas, a propósito, ni el archivo con las claves de las apps (`.env` o `rag-enchufable.env`): guardá una copia aparte.

En los comandos que siguen, con Podman va `podman` en lugar de `docker`.

| Para | Comando |
| --- | --- |
| Ver las copias que hay | `docker exec rag-enchufable node dist/copia.js listar` |
| Hacer una ahora y guardarla en esta carpeta | `docker exec rag-enchufable node dist/copia.js sacar > copia.db` |
| Ver si alguna falló | `docker logs rag-enchufable 2>&1 \| grep -i copia` |

### Llevarla a otra computadora

`traer-copia.sh` corre en tu computadora: entra al servidor por `ssh`, trae una copia y guarda las últimas 30 en `~/copias-rag`. No usa ningún servicio de internet.

1. En tu computadora, bajalo:

   ```bash
   mkdir -p ~/copias-rag
   curl -fL -o ~/copias-rag/traer-copia.sh https://raw.githubusercontent.com/jmrodev/rag-server/main/deploy/traer-copia.sh
   chmod +x ~/copias-rag/traer-copia.sh
   ```

2. Tiene que poder entrar sin escribir la contraseña. Si todavía no es así, creá una llave **sin frase** (Enter en las preguntas) y copiala al servidor:

   ```bash
   [ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519
   ssh-copy-id usuario@servidor
   ```

3. Probalo: `~/copias-rag/traer-copia.sh usuario@servidor`

4. Para que se haga solo, agregá a `crontab -e` una línea por servidor:

   ```
   0 * * * * $HOME/copias-rag/traer-copia.sh usuario@servidor >> $HOME/copias-rag/registro.log 2>&1
   ```

   Prueba cada hora, pero guarda una sola copia por día: no importa a qué hora prendas la computadora. Si pasan 3 días sin que llegue ninguna, aparece un aviso en la pantalla (necesita `notify-send`, que viene en casi todos los escritorios).

### Restaurar

Lo que había antes de restaurar no se borra: queda en la lista como `antes-de-restaurar-…`, y se puede volver atrás de la misma forma.

1. Elegí la copia. Mientras tanto el servicio sigue andando:

   ```bash
   # Una de las que hay en el servidor
   docker exec rag-enchufable node dist/copia.js restaurar rag-2026-12-28.db

   # Una que trajiste a tu computadora
   ssh usuario@servidor docker exec -i rag-enchufable node dist/copia.js restaurar - < ~/copias-rag/servidor/rag-2026-12-28.db
   ```

2. Reiniciá el servicio: `docker restart rag-enchufable`, o con Podman `systemctl --user restart rag-enchufable`.

3. Mirá en `/probar` que estén los documentos.

**Si el servicio no arranca** porque la base se dañó, el paso 1 no funciona con `exec`. Usá esto en su lugar, en el servidor, y seguí con el paso 2:

```bash
# Docker
docker run --rm -i --volumes-from rag-enchufable ghcr.io/jmrodev/rag-enchufable node dist/copia.js restaurar rag-2026-12-28.db

# Podman
podman run --rm -i -v rag-datos:/app/data ghcr.io/jmrodev/rag-enchufable node dist/copia.js restaurar rag-2026-12-28.db
```

**Si es un servidor nuevo**, instalá el servicio, arrancalo y restaurá la copia que tenés en tu computadora.
