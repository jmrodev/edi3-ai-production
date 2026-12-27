/**
 * Parte un texto en fragmentos de hasta `size` caracteres con solapamiento.
 * Corta en el límite natural más cercano al final (párrafo, línea, oración o
 * palabra) para no dejar frases a la mitad.
 */
export function createChunks(text: string, size = 1000, overlap = 100): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = start + size >= text.length ? text.length : findBreak(text, start, size);
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end === text.length) break;
    // El solapamiento arranca en un comienzo de palabra, si hay alguno cerca.
    const space = text.indexOf(' ', end - overlap);
    start = space >= 0 && space < end ? space + 1 : end - overlap;
  }
  return chunks;
}

function findBreak(text: string, start: number, size: number): number {
  const minimum = Math.floor(size * 0.6);
  const window = text.slice(start, start + size);
  for (const separator of ['\n\n', '\n', '. ', ' ']) {
    const index = window.lastIndexOf(separator);
    if (index >= minimum) return start + index + separator.length;
  }
  return start + size;
}
