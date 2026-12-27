# Despliegue

Cada cambio en `main` publica `ghcr.io/jmrodev/rag-enchufable` (`.github/workflows/publish.yml`). El servidor revisa cada 5 minutos si hay una imagen nueva y la pone a andar. Si no responde, vuelve a la anterior.

El servidor busca la imagen y GitHub nunca entra al servidor, así que este repositorio público no necesita guardar ninguna clave de acceso.

## Instalación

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

Los documentos están en el volumen `rag-datos`. Para sacar una copia sin apagar el servicio:

```bash
docker exec rag-enchufable node -e "require('better-sqlite3')('/app/data/rag.db').backup('/app/data/copia.db')"
docker cp rag-enchufable:/app/data/copia.db .
```
