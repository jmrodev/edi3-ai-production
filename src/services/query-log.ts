import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { dbInstance, toFtsTerms } from '../db.js';

/** 'unavailable': no respondió ningún motor de IA. */
export type QueryOutcome = 'found' | 'not_found' | 'unavailable';

export interface LoggedQuery {
  id: number;
  createdAt: string;
  app: string;
  tenantId: string;
  question: string;
  outcome: QueryOutcome;
  documents: string[];
}

const HOUR = 60 * 60 * 1000;
/** Para que una app descontrolada no llene el disco. */
const MAX_ROWS = 50000;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;
/** Siete cifras o más, con separadores: teléfonos, documentos, tarjetas y fechas completas. */
const NUMBER = /\+?\(?\d(?:[\s.\-/()]{0,2}\d){6,}/g;
/** "Dr. Pérez": ese punto no termina la oración, y lo que sigue es un nombre. */
const TITLE = /^(?:Dra?|Sra?|Srta|Lic|Prof|Ing)$/;
const AFTER_TITLE = /(?<!\p{L})(?:Dra?|Sra?|Srta|Lic|Prof|Ing)\.$/u;
const INTRODUCED = /(?<!\p{L})(me llamo|se llama|mi nombre es)\s+(?!(?:el|la|los|las|un|una|mi|tu|su|ese|esa|este|esta|eso|esto)(?!\p{L}))\p{L}+(?:\s+\p{L}+)?/giu;

/**
 * Tapa datos personales antes de guardar. Los nombres se reconocen por la mayúscula, salvo que la
 * palabra esté en los documentos (`isKnown`). Un nombre en minúscula, o solo al comienzo, puede pasar.
 */
export function maskPersonalData(text: string, isKnown: (word: string) => boolean): string {
  const masked = text
    .replace(EMAIL, '[correo]').replace(LINK, '[enlace]').replace(NUMBER, '[número]')
    .replace(INTRODUCED, '$1 [nombre]');

  // Todo en mayúsculas: no dicen nada.
  if (!/\p{Ll}/u.test(text)) return masked;

  const words = [...masked.matchAll(/(?<![\p{L}[])\p{L}+/gu)].map(match => {
    const word = match[0];
    const before = masked.slice(0, match.index).trimEnd();
    const isSigla = word.length <= 4 && word === word.toUpperCase() && word.length > 1;
    return {
      start: match.index, end: match.index + word.length,
      opening: before === '' || (/[.!?¿¡:\n"(]$/.test(before) && !AFTER_TITLE.test(before)),
      name: /^\p{Lu}/u.test(word) && !isSigla && !TITLE.test(word) && toFtsTerms(word).length > 0 && !isKnown(word)
    };
  });
  let result = '';
  let end = 0;
  words.forEach((word, i) => {
    const next = words[i + 1];
    // La primera palabra siempre lleva mayúscula: cuenta como nombre solo si le sigue otro.
    const isName = word.name && (!word.opening
      || (next?.name && !next.opening && /^\s+$/.test(masked.slice(word.end, next.start))));
    if (!isName) return;
    result += masked.slice(end, word.start) + '[nombre]';
    end = word.end;
  });
  return (result + masked.slice(end)).replace(/\[nombre\](\s+\[nombre\])+/g, '[nombre]');
}

/** QUERY_LOG_DAYS: 30 por defecto. Con 0 no se guarda ninguna pregunta. */
export function queryLogDaysFrom(env: NodeJS.ProcessEnv): number {
  const days = Number(env.QUERY_LOG_DAYS || 30);
  if (!Number.isInteger(days) || days < 0 || days > 3650) throw new Error(`QUERY_LOG_DAYS inválido: ${env.QUERY_LOG_DAYS}`);
  return days;
}

/** Qué se preguntó y si se encontró. Va en un archivo aparte de los documentos: así no entra en las copias de seguridad. */
export class QueryLog {
  private db: Database.Database;

  constructor(
    file: string,
    readonly days: number,
    private isKnown: (tenantId: string, word: string) => boolean,
    private now: () => Date = () => new Date()
  ) {
    if (file !== ':memory:') mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    this.db = new Database(file);
    if (file !== ':memory:') chmodSync(file, 0o600);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('secure_delete = ON'); // Lo borrado no queda legible en el archivo.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS queries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        app TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        question TEXT NOT NULL,
        outcome TEXT NOT NULL,
        documents TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_queries_date ON queries(created_at);
    `);
    this.purge();
  }

  record(query: Omit<LoggedQuery, 'id' | 'createdAt'>): void {
    if (this.days === 0) return;
    // No poder anotar no puede dejar sin respuesta a quien pregunta. El error no se muestra entero: podría traer la pregunta.
    try {
      const question = maskPersonalData(query.question, word => this.isKnown(query.tenantId, word));
      this.db.prepare(
        'INSERT INTO queries (created_at, app, tenant_id, question, outcome, documents) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(this.now().toISOString(), query.app, query.tenantId, question, query.outcome, JSON.stringify([...new Set(query.documents)]));
    } catch (err: any) {
      console.error('[rag] No se pudo anotar una consulta:', err.code || err.name);
    }
  }

  list(filter: { outcome?: QueryOutcome; app?: string; before?: number; limit: number }): LoggedQuery[] {
    const rows = this.db.prepare(`
      SELECT id, created_at AS createdAt, app, tenant_id AS tenantId, question, outcome, documents FROM queries
      WHERE (@outcome IS NULL OR outcome = @outcome) AND (@app IS NULL OR app = @app) AND (@before IS NULL OR id < @before)
      ORDER BY id DESC LIMIT @limit
    `).all({ outcome: null, app: null, before: null, ...filter }) as (Omit<LoggedQuery, 'documents'> & { documents: string })[];
    return rows.map(row => ({ ...row, documents: JSON.parse(row.documents) }));
  }

  clear(): void {
    this.db.prepare('DELETE FROM queries').run();
    this.db.pragma('wal_checkpoint(TRUNCATE)');
  }

  purge(): void {
    const oldest = new Date(this.now().getTime() - this.days * 24 * HOUR).toISOString();
    const { changes } = this.db.prepare(
      'DELETE FROM queries WHERE created_at <= ? OR id <= (SELECT MAX(id) FROM queries) - ?'
    ).run(oldest, MAX_ROWS);
    if (changes) this.db.pragma('wal_checkpoint(TRUNCATE)');
  }

  /** Cada hora, para que lo viejo se borre aunque nadie pregunte. */
  startPurging(): void {
    setInterval(() => {
      try { this.purge(); } catch (err: any) { console.error('[rag] No se pudieron borrar las consultas viejas:', err.message); }
    }, HOUR).unref();
  }

  close(): void {
    this.db.close();
  }
}

const dbPath = process.env.SQLITE_DB_PATH;
export const queryLog = new QueryLog(
  dbPath ? path.join(path.dirname(path.resolve(dbPath)), 'consultas.db') : ':memory:',
  queryLogDaysFrom(process.env),
  (tenantId, word) => dbInstance.mentions(tenantId, word)
);
