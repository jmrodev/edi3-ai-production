import { randomUUID } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync
} from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/** Cuántas copias diarias quedan en el servidor. */
const KEEP = 7;
const DAILY = /^rag-\d{4}-\d{2}-\d{2}\.db$/;
const PARTIAL = '.parcial';
const HOUR = 60 * 60 * 1000;

export const backupDir = (dbPath: string) => path.join(path.dirname(path.resolve(dbPath)), 'copias');
const pendingRestore = (dbPath: string) => `${path.resolve(dbPath)}.restaurar`;

/** Con su -wal: ahí está lo escrito que todavía no pasó a la base. */
const databaseSize = (file: string) =>
  [file, `${file}-wal`].reduce((sum, name) => sum + (statSync(name, { throwIfNoEntry: false })?.size ?? 0), 0);

export function newPartial(dbPath: string): string {
  mkdirSync(backupDir(dbPath), { recursive: true, mode: 0o700 });
  return path.join(backupDir(dbPath), `${randomUUID()}${PARTIAL}`);
}

/**
 * Copia una base en uso, sin frenar el servicio, y comprueba que la copia sirva.
 * `target` aparece recién cuando está completa: nunca queda una copia por la mitad con nombre de buena.
 */
export async function copyDatabase(source: string, target: string, dbPath: string): Promise<void> {
  const partial = newPartial(dbPath);
  try {
    const size = databaseSize(source);
    const disk = statfsSync(path.dirname(partial));
    // Una copia no puede dejar sin lugar a la base.
    if (disk.bavail * disk.bsize < size * 2) throw new Error('No hay lugar suficiente en el disco para la copia.');

    const db = new Database(source, { readonly: true, fileMustExist: true });
    try {
      await db.backup(partial);
    } finally {
      db.close();
    }
    chmodSync(partial, 0o600);

    const copy = new Database(partial);
    try {
      copy.pragma('journal_mode = DELETE'); // Queda en un solo archivo.
      if (copy.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('La base está dañada.');
      if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE name = 'knowledge_documents'").get()) {
        throw new Error('El archivo no es una base de este servicio.');
      }
    } finally {
      copy.close();
    }
    renameSync(partial, target);
  } finally {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(partial + suffix, { force: true });
  }
}

export function listBackups(dbPath: string): { name: string; bytes: number }[] {
  const dir = backupDir(dbPath);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(name => name.endsWith('.db')).sort()
    .map(name => ({ name, bytes: databaseSize(path.join(dir, name)) }));
}

/** Hace la copia del día si falta, y recién entonces borra las que sobran. Devuelve su nombre, o undefined si ya estaba. */
export async function dailyBackup(dbPath: string, now = new Date()): Promise<string | undefined> {
  const dir = backupDir(dbPath);
  const name = `rag-${now.toISOString().slice(0, 10)}.db`;
  if (existsSync(path.join(dir, name))) return undefined;
  await copyDatabase(dbPath, path.join(dir, name), dbPath);

  const files = readdirSync(dir);
  const old = files.filter(file => DAILY.test(file)).sort().slice(0, -KEEP);
  // Restos de una copia cortada por un apagón.
  const leftovers = files.filter(file => file.includes(PARTIAL) && statSync(path.join(dir, file)).mtimeMs < now.getTime() - 24 * HOUR);
  for (const file of [...old, ...leftovers]) rmSync(path.join(dir, file), { force: true });
  return name;
}

/** Se fija cada hora, no cada 24: así un reinicio o una falla no saltean el día. */
export function startBackups(dbPath: string): void {
  const run = () => dailyBackup(dbPath).then(
    name => { if (name) console.log(`[rag] Copia de seguridad hecha: ${name}`); },
    err => console.error('[rag] No se pudo hacer la copia de seguridad:', err.message)
  );
  void run();
  setInterval(run, HOUR).unref();
}

/** Deja una copia ya comprobada lista para usarse. Se aplica cuando arranca el servicio. */
export const prepareRestore = (dbPath: string, source: string) => copyDatabase(source, pendingRestore(dbPath), dbPath);

/**
 * Solo puede llamarla el servicio, antes de abrir la base. Lo que había no se borra:
 * queda entre las copias. Si se corta la luz en el medio, el próximo arranque termina.
 */
export function applyPendingRestore(dbPath: string): string | undefined {
  const pending = pendingRestore(dbPath);
  if (!existsSync(pending)) return undefined;
  const stamp = statSync(pending).mtime.toISOString().slice(0, 19).replace(/:/g, '-');
  const previous = `antes-de-restaurar-${stamp}.db`;
  mkdirSync(backupDir(dbPath), { recursive: true, mode: 0o700 });
  // El -wal tiene cambios que todavía no pasaron a la base: va con ella.
  for (const suffix of ['-wal', '-shm', '']) {
    if (existsSync(dbPath + suffix)) renameSync(dbPath + suffix, path.join(backupDir(dbPath), previous + suffix));
  }
  renameSync(pending, dbPath);
  return previous;
}
