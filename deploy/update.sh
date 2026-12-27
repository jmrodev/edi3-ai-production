#!/usr/bin/env bash
# Corre en el servidor, por cron. Si hay una imagen nueva la pone a andar; si no responde, vuelve a la anterior.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

IMAGE=ghcr.io/jmrodev/rag-enchufable
CONTAINER=rag-enchufable
log() { echo "$(date '+%F %T') $*"; }

exec 9> .update.lock
flock -n 9 || exit 0

healthy() {
  for _ in $(seq 1 20); do
    docker exec "$CONTAINER" node -e \
      "fetch('http://127.0.0.1:8000/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))" \
      > /dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

docker pull -q "$IMAGE:latest" > /dev/null
new=$(docker image inspect -f '{{.Id}}' "$IMAGE:latest")
current=$(docker inspect -f '{{.Image}}' "$CONTAINER" 2> /dev/null || true)

[ "$new" = "$current" ] && exit 0
# Una imagen que ya falló no se vuelve a probar: se espera la próxima.
[ "$new" = "$(cat .failed-image 2> /dev/null || true)" ] && exit 0

log "Actualizando a $new"
if RAG_TAG=latest docker compose up -d --pull never && healthy; then
  rm -f .failed-image
  # Se marca apenas se comprueba que anda: es la que se usa para volver atrás.
  docker tag "$IMAGE:latest" "$IMAGE:stable"
  # Solo versiones viejas de este servicio: en el servidor hay imágenes de otros proyectos
  docker image prune -f --filter label=app=rag-enchufable > /dev/null
  log "Listo"
  exit 0
fi

log "La versión nueva no responde"
docker logs --tail 30 "$CONTAINER" 2>&1 || true
echo "$new" > .failed-image
if docker image inspect "$IMAGE:stable" > /dev/null 2>&1; then
  RAG_TAG=stable docker compose up -d --pull never
  if healthy; then log "Volvió la versión anterior"; else log "La versión anterior tampoco responde: revisar a mano"; fi
fi
exit 1
