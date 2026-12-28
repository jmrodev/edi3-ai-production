import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mammoth from 'mammoth';

const run = promisify(execFile);

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF = 'application/pdf';
const TEXT = 'text/plain';

const MAX_PAGES = 200;
/** Con menos texto que esto, la página se trata como escaneada (un escaneo puede traer solo el sello de la app). */
const MIN_PAGE_TEXT = 100;
/** Lado mayor de la página dibujada: se lee bien y ocupa pocos MB aunque el original sea un afiche. */
const PAGE_PIXELS = 2000;
const MAX_FAILURES_IN_A_ROW = 3;

/** Error con un mensaje pensado para mostrar a quien subió el archivo. */
export class ExtractError extends Error {}

export interface Extraction {
  text: string;
  /** Qué revisar con cuidado. */
  warning?: string;
}

/** Lee el texto de una imagen. En producción es Gemini. */
export type ImageReader = (image: Buffer, mimeType: string) => Promise<string>;

/** Tipo real del archivo según su contenido, no según lo que diga el nombre. */
export function detectType(file: Buffer, filename: string): string {
  const starts = (hex: string) => file.subarray(0, hex.length / 2).toString('hex') === hex;
  if (file.subarray(0, 1024).includes('%PDF-')) return PDF;
  if (starts('ffd8ff')) return 'image/jpeg';
  if (starts('89504e47')) return 'image/png';
  if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (file.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heif)$/.test(file.toString('latin1', 8, 12))) {
    return 'image/heic';
  }
  if (starts('504b0304') && file.includes('word/document.xml')) return DOCX;
  if (starts('d0cf11e0')) {
    throw new ExtractError('Es un Word antiguo (.doc). Abrilo y guardalo como .docx o PDF.');
  }
  if (/\.(txt|md|csv)$/i.test(filename) && !file.includes(0)) return TEXT;
  throw new ExtractError('Formato no admitido. Se aceptan PDF, Word (.docx), texto (.txt, .md, .csv) y fotos (JPG, PNG, WEBP, HEIC).');
}

/** Saca espacios sobrantes sin perder los párrafos ni las filas de las tablas. */
function tidy(text: string): string {
  return text
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]{3,}/g, '   ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function fromPlainText(file: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch {
    // Los .txt viejos de Windows no vienen en UTF-8.
    return new TextDecoder('windows-1252').decode(file);
  }
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

async function fromDocx(file: Buffer): Promise<string> {
  const { value } = await mammoth.convertToHtml(
    { buffer: file },
    { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }
  );
  return value
    // Cada fila de una tabla queda en un renglón: el precio no se separa de su producto.
    .replace(/<\/p>(?=\s*<\/t[dh]>)/g, '')
    .replace(/<\/t[dh]>(?=\s*<t[dh])/g, ' | ')
    .replace(/<\/tr>|<br \/>|<\/li>/g, '\n')
    .replace(/<li>/g, '- ')
    .replace(/<\/(p|h[1-6]|table)>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(lt|gt|quot|#39|amp);/g, entity => ENTITIES[entity]!);
}

async function fromPdf(file: Buffer, readImage: ImageReader, onProgress: (note: string) => void): Promise<Extraction> {
  const dir = await mkdtemp(path.join(tmpdir(), 'rag-'));
  try {
    const source = path.join(dir, 'original.pdf');
    await writeFile(source, file);
    const pages = await pdfPages(source);

    const unread: number[] = [];
    let scanned = 0;
    let failuresInARow = 0;
    let lastError: unknown;
    for (const [index, text] of pages.entries()) {
      if (text.replace(/\s/g, '').length >= MIN_PAGE_TEXT) continue;
      scanned++;
      const number = index + 1;
      onProgress(`Leyendo la página ${number} de ${pages.length}`);
      try {
        // Si Gemini no responde, no tiene sentido insistir con cada página que falta.
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) throw lastError;
        pages[index] = await readImage(await drawPage(source, number), 'image/jpeg');
        failuresInARow = 0;
      } catch (err: any) {
        failuresInARow++;
        lastError = err;
        unread.push(number);
        pages[index] = `${text.trim()}\n[Página ${number}: no se pudo leer]`;
        console.warn(`[rag] No se pudo leer la página ${number}: ${err.message}`);
      }
    }
    if (unread.length === pages.length) {
      if (lastError instanceof ExtractError) throw lastError;
      throw new ExtractError('No se pudo leer el escaneado con Gemini. Probá de nuevo en un rato.');
    }
    const text = pages.join('\n\n');
    if (unread.length > 0) {
      return { text, warning: `No se pudieron leer estas páginas: ${unread.join(', ')}. Completalas a mano o volvé a intentar.` };
    }
    return { text, ...(scanned > 0 ? { warning: CHECK_SCAN } : {}) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const CHECK_SCAN = 'Se leyó de una imagen: compará números, nombres y fechas con el original.';

async function pdfPages(source: string): Promise<string[]> {
  try {
    // Poppler corre en otro proceso: un PDF roto o pesado no frena ni tira el servicio.
    const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', '-l', String(MAX_PAGES + 1), source, '-'], {
      maxBuffer: 32 * 1024 * 1024, timeout: 60000, killSignal: 'SIGKILL'
    });
    // Cada página termina con un salto de página.
    const pages = stdout.split('\f').slice(0, -1);
    if (pages.length > MAX_PAGES) throw new ExtractError(`El PDF tiene más de ${MAX_PAGES} páginas. Dividilo en partes.`);
    if (pages.length === 0) throw new ExtractError('El PDF no tiene páginas.');
    return pages;
  } catch (err: any) {
    if (err instanceof ExtractError) throw err;
    if (err.code === 'ENOENT') throw new ExtractError('Falta instalar poppler-utils en el servidor para leer PDF.');
    if (/password/i.test(err.stderr || '')) throw new ExtractError('El PDF tiene contraseña. Guardalo sin contraseña y volvé a subirlo.');
    throw new ExtractError('No se pudo abrir el PDF: puede estar dañado.');
  }
}

async function drawPage(source: string, page: number): Promise<Buffer> {
  const { stdout } = await run(
    'pdftoppm',
    ['-f', String(page), '-l', String(page), '-singlefile', '-scale-to', String(PAGE_PIXELS), '-jpeg', source],
    { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: 60000, killSignal: 'SIGKILL' }
  );
  return stdout;
}

export async function extractText(
  file: Buffer,
  type: string,
  readImage: ImageReader,
  onProgress: (note: string) => void = () => {}
): Promise<Extraction> {
  let result: Extraction;
  if (type === PDF) result = await fromPdf(file, readImage, onProgress);
  else if (type === DOCX) {
    result = { text: await fromDocx(file).catch(() => { throw new ExtractError('No se pudo abrir el Word: puede estar dañado.'); }) };
  } else if (type === TEXT) result = { text: fromPlainText(file) };
  else result = { text: await readImage(file, type), warning: CHECK_SCAN };

  const text = tidy(result.text);
  if (!text) throw new ExtractError('No se encontró texto en el archivo.');
  return { ...result, text };
}
