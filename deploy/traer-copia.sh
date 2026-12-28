#!/usr/bin/env bash
# Corre en TU computadora, no en el servidor. Trae por ssh una copia de la base y guarda las últimas 30.
#   ./traer-copia.sh usuario@servidor [carpeta]
# Sirve con Docker y con Podman. Desde cron se puede correr cada hora: hace una sola copia por día.
set -euo pipefail
umask 077

server=${1:?Uso: traer-copia.sh usuario@servidor [carpeta]}
folder=${2:-$HOME/copias-rag/${server#*@}}
KEEP=30
mkdir -p "$folder"
cd "$folder"

exec 9> .lock
flock -n 9 || exit 0

target=rag-$(date +%F).db
[ -e "$target" ] && exit 0

fail() {
  echo "$(date '+%F %T') $*" >&2
  # Si hace 3 días que no llega ninguna, avisa en la pantalla, una vez por día.
  if [ -z "$(find . -maxdepth 1 -name 'rag-*.db' -mtime -3)" ] && [ -z "$(find . -maxdepth 1 -name .avisado -mtime -1)" ]; then
    export DBUS_SESSION_BUS_ADDRESS=${DBUS_SESSION_BUS_ADDRESS:-unix:path=/run/user/$(id -u)/bus}
    notify-send -u critical "Copia del RAG" "Hace días que no llega ninguna copia de $server" 2> /dev/null && touch .avisado
  fi
  exit 1
}

remote='for m in docker podman; do
  if $m container inspect rag-enchufable > /dev/null 2>&1; then exec $m exec rag-enchufable node dist/copia.js sacar; fi
done
echo "rag-enchufable no está andando en este servidor" >&2; exit 1'

trap 'rm -f .parcial' EXIT
ssh -o BatchMode=yes -o ConnectTimeout=15 -- "$server" "sh -c '$remote'" > .parcial || fail "No se pudo traer la copia de $server"
[ "$(head -c 15 .parcial | tr -d '\0')" = "SQLite format 3" ] || fail "Lo que llegó de $server no es una copia"
mv .parcial "$target"
echo "$(date '+%F %T') Copia guardada: $folder/$target"

# Los nombres llevan la fecha: ordenados, las primeras son las más viejas.
find . -maxdepth 1 -name 'rag-????-??-??.db' | sort | head -n "-$KEEP" | xargs -r rm -f --
