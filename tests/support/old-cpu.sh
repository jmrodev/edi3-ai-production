#!/bin/sh
# Arranque de la imagen con un procesador emulado: Intel Celeron 4x0 (2007), sin SSE4, POPCNT ni AVX.
# /qemu es qemu-x86_64-static. Los programas de PDF también pasan por la emulación.
set -e
CPU=Conroe
mkdir -p /tmp/bin
for program in pdftotext pdftoppm; do
  printf '#!/bin/sh\nexec /qemu -cpu %s /usr/bin/%s "$@"\n' "$CPU" "$program" > "/tmp/bin/$program"
  chmod +x "/tmp/bin/$program"
done
PATH=/tmp/bin:$PATH exec /qemu -cpu "$CPU" /usr/local/bin/node dist/index.js
