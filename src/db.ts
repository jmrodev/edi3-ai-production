import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export interface RetrievedChunk {
  chunkId: number;
  documentId: string;
  title: string;
  chunkIndex: number;
  content: string;
}

export interface KeywordMatch extends RetrievedChunk {
  /** De 0 a 1: qué parte de la pregunta aparece en el fragmento. Las palabras raras pesan más. */
  coverage: number;
  /** 1 si además se lo puede comparar por significado. */
  embedded: 0 | 1;
}

export interface VectorMatch extends RetrievedChunk {
  similarity: number;
  vector: Float32Array;
}

export interface DocumentSummary {
  documentId: string;
  title: string;
  chunks: number;
  updatedAt: string;
  /** true: por ahora se encuentra solo por palabras, y se completa solo. */
  semanticPending: boolean;
}

export interface StoredDocument {
  documentId: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface DraftSummary {
  id: string;
  filename: string;
  type: string;
  title: string;
  status: 'processing' | 'ready' | 'error';
  /** Avance, advertencia o motivo del error, para mostrar. */
  note: string | null;
  createdAt: string;
}

export interface Draft extends DraftSummary {
  content: string;
}

/** Tope de una clave. null: sin tope. */
export interface AppLimits {
  name: string | null;
  dailyQueries: number | null;
  monthlyUsd: number | null;
}

export interface UsageTotals {
  queries: number;
  notFound: number;
  /** Pedidos que no se atendieron por el tope. */
  rejected: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

const USAGE_COLUMNS = {
  queries: 'queries', notFound: 'not_found', rejected: 'rejected', tokensIn: 'tokens_in', tokensOut: 'tokens_out', costUsd: 'cost_usd'
} as const;

const DRAFT_COLUMNS = `id, filename, type, title, status, note, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS createdAt`;

const STOPWORDS = new Set((
  'a al algo ante asi aun cada como con contra cual cuales cuando cuanto cuanta cuantos cuantas de del desde donde dos e el ella ellos ' +
  'en entre era es esa ese eso esta estan estar este esto fue ha hace hacer hacia han hasta hay la las le les lo los mas me mi mis muy ' +
  'ni no nos o otra otro para pero por porque puede puedo que quien se sea ser si sin sobre son su sus te tengo tiene toda todo tu un una uno y ya yo ' +
  'hola buenas buenos gracias favor quiero queria quisiera necesito saber algo tambien ahi alli aca ahora bien ' +
  'tienen tenes tenemos tenia pueden podes podemos podria seria estoy estas estamos vos usted ustedes ' +
  'an and are at be by can do does for from how i in is it my of on or the this to was what when where which who why will with you your'
).split(' '));

/** "Buenas tardes" es un saludo: no tiene que encontrar el turno tarde. */
const GREETINGS = /\bbuen[oa]?s? (dias?|tardes?|noches?)\b/g;

const CHUNK_COLUMNS = `
  c.id AS chunkId, c.document_id AS documentId, d.title AS title,
  c.chunk_index AS chunkIndex, c.content AS content`;

/** Convierte texto libre en términos FTS5 seguros: nada del usuario se interpreta como sintaxis. */
export function toFtsTerms(text: string): string[] {
  const words = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(GREETINGS, ' ').match(/[\p{L}\p{N}]+/gu) || [];
  const terms = new Set(
    words
      .filter(word => word.length > 1 && !STOPWORDS.has(word))
      // Plural simple + prefijo: "turnos" encuentra "turno" y viceversa.
      .map(word => (word.length > 3 ? `"${word.replace(/(es|s)$/, '')}"*` : `"${word}"`))
  );
  return [...terms].slice(0, 50);
}

export class VectorDatabase {
  private db: Database.Database;

  constructor(dbPath: string = ':memory:') {
    if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    this.db = new Database(dbPath);
    this.init();
  }

  private init() {
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');

    // Tabla de documentos indexados con partición estricta por tenantId
    this.db.exec(`
      -- Ajustes del servicio cambiados por API (clave y modelo de Gemini).
      CREATE TABLE IF NOT EXISTS app_settings (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(tenant_id, document_id)
      );

      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        content TEXT NOT NULL,
        embedding_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (tenant_id, document_id) REFERENCES knowledge_documents(tenant_id, document_id) ON DELETE CASCADE,
        UNIQUE(tenant_id, document_id, chunk_index)
      );

      CREATE INDEX IF NOT EXISTS idx_chunks_tenant ON knowledge_chunks(tenant_id);

      CREATE TABLE IF NOT EXISTS knowledge_embeddings (
        chunk_id INTEGER PRIMARY KEY REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
        model TEXT NOT NULL,
        vector BLOB NOT NULL
      );

      -- Archivos subidos que esperan revisión. Las búsquedas no leen esta tabla.
      CREATE TABLE IF NOT EXISTS document_drafts (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'processing',
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        file BLOB NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_drafts_tenant ON document_drafts(tenant_id);

      -- Uso por clave y por día. Solo números: las preguntas van en otro archivo (query-log.ts).
      CREATE TABLE IF NOT EXISTS app_usage (
        day TEXT NOT NULL,
        app TEXT NOT NULL,
        queries INTEGER NOT NULL DEFAULT 0,
        not_found INTEGER NOT NULL DEFAULT 0,
        rejected INTEGER NOT NULL DEFAULT 0,
        tokens_in INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (day, app)
      );

      CREATE TABLE IF NOT EXISTS app_limits (
        app TEXT PRIMARY KEY,
        name TEXT,
        daily_queries INTEGER,
        monthly_usd REAL
      );

      -- Índice de palabras, sin distinguir tildes. rowid = knowledge_chunks.id
      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
        title, content, tokenize = 'unicode61 remove_diacritics 2'
      );

      CREATE TRIGGER IF NOT EXISTS knowledge_chunks_fts_insert AFTER INSERT ON knowledge_chunks BEGIN
        INSERT INTO knowledge_fts(rowid, title, content)
        SELECT new.id, d.title, new.content FROM knowledge_documents d
        WHERE d.tenant_id = new.tenant_id AND d.document_id = new.document_id;
      END;

      CREATE TRIGGER IF NOT EXISTS knowledge_chunks_fts_delete AFTER DELETE ON knowledge_chunks BEGIN
        DELETE FROM knowledge_fts WHERE rowid = old.id;
      END;

      -- Bases creadas antes de este índice: se completa lo que falte.
      INSERT INTO knowledge_fts(rowid, title, content)
      SELECT c.id, d.title, c.content FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.tenant_id = c.tenant_id AND d.document_id = c.document_id
      WHERE c.id NOT IN (SELECT rowid FROM knowledge_fts);
    `);
  }

  public getSetting(name: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM app_settings WHERE name = ?').get(name) as { value: string } | undefined;
    return row?.value;
  }

  public saveSettings(settings: Record<string, string>): void {
    const save = this.db.prepare(
      'INSERT INTO app_settings (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value'
    );
    this.db.transaction(() => {
      for (const [name, value] of Object.entries(settings)) save.run(name, value);
    })();
  }

  public clearSettings(): void {
    this.db.prepare('DELETE FROM app_settings').run();
  }

  public addUsage(day: string, app: string, changes: Partial<UsageTotals>): void {
    const fields = (Object.keys(USAGE_COLUMNS) as (keyof UsageTotals)[]).filter(field => changes[field]);
    if (fields.length === 0) return;
    const columns = fields.map(field => USAGE_COLUMNS[field]);
    this.db.prepare(`
      INSERT INTO app_usage (day, app, ${columns.join(', ')}) VALUES (?, ?, ${columns.map(() => '?').join(', ')})
      ON CONFLICT(day, app) DO UPDATE SET ${columns.map(name => `${name} = ${name} + excluded.${name}`).join(', ')}
    `).run(day, app, ...fields.map(field => changes[field]));
  }

  /** Suma por clave de los días que empiezan con `period`: "2026-12-28" es un día y "2026-12" un mes. */
  public usageByApp(period: string): Map<string, UsageTotals> {
    const sums = Object.entries(USAGE_COLUMNS).map(([field, column]) => `SUM(${column}) AS ${field}`).join(', ');
    const rows = this.db.prepare(
      `SELECT app, ${sums} FROM app_usage WHERE day >= ? AND day < ? GROUP BY app`
    ).all(period, `${period}~`) as (UsageTotals & { app: string })[];
    return new Map(rows.map(({ app, ...totals }) => [app, totals]));
  }

  public getLimits(app: string): AppLimits | undefined {
    return this.db.prepare(
      'SELECT name, daily_queries AS dailyQueries, monthly_usd AS monthlyUsd FROM app_limits WHERE app = ?'
    ).get(app) as AppLimits | undefined;
  }

  public saveLimits(app: string, { name, dailyQueries, monthlyUsd }: AppLimits): void {
    this.db.prepare('INSERT OR REPLACE INTO app_limits (app, name, daily_queries, monthly_usd) VALUES (?, ?, ?, ?)')
      .run(app, name, dailyQueries, monthlyUsd);
  }

  /** true si la palabra aparece en algún documento del grupo. */
  public mentions(tenantId: string, word: string): boolean {
    return this.db.prepare(`
      SELECT 1 FROM knowledge_fts f JOIN knowledge_chunks c ON c.id = f.rowid
      WHERE knowledge_fts MATCH ? AND c.tenant_id = ? LIMIT 1
    `).get(`"${word.replace(/"/g, '')}"`, tenantId) !== undefined;
  }

  public upsertDocument(
    tenantId: string,
    documentId: string,
    title: string,
    content: string,
    chunks: string[],
    embeddings?: { model: string; vectors: Float32Array[] }
  ): void {
    const upsertDoc = this.db.prepare(`
      INSERT INTO knowledge_documents (tenant_id, document_id, title, content)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant_id, document_id) DO UPDATE SET
        title = excluded.title,
        content = excluded.content,
        created_at = CURRENT_TIMESTAMP
    `);
    const deleteOldChunks = this.db.prepare(
      'DELETE FROM knowledge_chunks WHERE tenant_id = ? AND document_id = ?'
    );
    const insertChunk = this.db.prepare(
      'INSERT INTO knowledge_chunks (tenant_id, document_id, chunk_index, content) VALUES (?, ?, ?, ?)'
    );
    const insertVector = this.db.prepare(
      'INSERT INTO knowledge_embeddings (chunk_id, model, vector) VALUES (?, ?, ?)'
    );

    this.db.transaction(() => {
      upsertDoc.run(tenantId, documentId, title, content);
      deleteOldChunks.run(tenantId, documentId);
      chunks.forEach((chunk, index) => {
        const { lastInsertRowid } = insertChunk.run(tenantId, documentId, index, chunk);
        const vector = embeddings?.vectors[index];
        if (embeddings && vector) {
          insertVector.run(lastInsertRowid, embeddings.model, Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength));
        }
      });
    })();
  }

  /** Búsqueda por palabras (BM25). Filtro por tenant obligatorio en la query. */
  public searchByKeywords(tenantId: string, query: string, limit: number, model = ''): KeywordMatch[] {
    const terms = toFtsTerms(query);
    if (terms.length === 0) return [];
    const rows = this.db.prepare(`
      SELECT ${CHUNK_COLUMNS},
        EXISTS (SELECT 1 FROM knowledge_embeddings e WHERE e.chunk_id = c.id AND e.model = ?) AS embedded
      FROM knowledge_fts f
      JOIN knowledge_chunks c ON c.id = f.rowid
      JOIN knowledge_documents d ON d.tenant_id = c.tenant_id AND d.document_id = c.document_id
      WHERE knowledge_fts MATCH ? AND c.tenant_id = ?
      ORDER BY bm25(knowledge_fts, 2.0, 1.0)
      LIMIT ?
    `).all(model, terms.join(' OR '), tenantId, limit) as Omit<KeywordMatch, 'coverage'>[];
    if (rows.length === 0) return [];

    const { total } = this.db.prepare(
      'SELECT COUNT(*) AS total FROM knowledge_chunks WHERE tenant_id = ?'
    ).get(tenantId) as { total: number };
    const chunksWith = this.db.prepare(`
      SELECT c.id FROM knowledge_fts f JOIN knowledge_chunks c ON c.id = f.rowid
      WHERE knowledge_fts MATCH ? AND c.tenant_id = ?
    `).pluck();
    const found = new Map(rows.map(row => [row.chunkId, 0]));
    let all = 0;
    for (const term of terms) {
      const ids = chunksWith.all(term, tenantId) as number[];
      // Una palabra que no está en ningún documento suele ser relleno o un sinónimo: pesa lo mínimo.
      const weight = ids.length === 0 ? 1 : 1 + Math.log((total + 1) / (ids.length + 1));
      all += weight;
      for (const id of ids) if (found.has(id)) found.set(id, found.get(id)! + weight);
    }
    return rows.map(row => ({ ...row, coverage: found.get(row.chunkId)! / all }));
  }

  /**
   * Búsqueda por significado: recorre los vectores del tenant. Es exacta y alcanza
   * para miles de fragmentos por proyecto; más que eso pide un índice vectorial.
   */
  public searchByVector(tenantId: string, model: string, query: Float32Array, limit: number): VectorMatch[] {
    const rows = this.db.prepare(`
      SELECT e.chunk_id AS chunkId, e.vector AS vector
      FROM knowledge_embeddings e
      JOIN knowledge_chunks c ON c.id = e.chunk_id
      WHERE c.tenant_id = ? AND e.model = ?
    `).iterate(tenantId, model) as IterableIterator<{ chunkId: number; vector: Buffer }>;

    const scored: { chunkId: number; similarity: number; vector: Buffer }[] = [];
    for (const { chunkId, vector } of rows) {
      if (vector.byteLength !== query.byteLength) continue;
      let similarity = 0;
      for (let i = 0; i < query.length; i++) similarity += query[i]! * vector.readFloatLE(i * 4);
      scored.push({ chunkId, similarity, vector });
    }
    scored.sort((a, b) => b.similarity - a.similarity);

    const load = this.db.prepare(`
      SELECT ${CHUNK_COLUMNS}
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.tenant_id = c.tenant_id AND d.document_id = c.document_id
      WHERE c.id = ? AND c.tenant_id = ?
    `);
    return scored.slice(0, limit).map(({ chunkId, similarity, vector }) => ({
      ...load.get(chunkId, tenantId) as RetrievedChunk,
      similarity,
      vector: Float32Array.from({ length: query.length }, (_, i) => vector.readFloatLE(i * 4))
    }));
  }

  /** `model` es el motor de búsqueda por significado en uso; null si no hay. */
  public listDocuments(tenantId: string, model: string | null): DocumentSummary[] {
    const rows = this.db.prepare(`
      SELECT d.document_id AS documentId, d.title AS title, COUNT(c.id) AS chunks,
             strftime('%Y-%m-%dT%H:%M:%SZ', d.created_at) AS updatedAt, COUNT(e.chunk_id) AS embedded
      FROM knowledge_documents d
      LEFT JOIN knowledge_chunks c ON c.tenant_id = d.tenant_id AND c.document_id = d.document_id
      LEFT JOIN knowledge_embeddings e ON e.chunk_id = c.id AND e.model = ?
      WHERE d.tenant_id = ?
      GROUP BY d.id
      ORDER BY d.document_id
    `).all(model, tenantId) as (DocumentSummary & { embedded: number })[];
    return rows.map(({ embedded, ...row }) => ({ ...row, semanticPending: model !== null && embedded < row.chunks }));
  }

  /** Documentos, de todos los grupos, con fragmentos sin vector de ese modelo. En orden al azar: uno que falle no frena siempre al resto. */
  public listPendingDocuments(model: string): { tenantId: string; documentId: string }[] {
    return this.db.prepare(`
      SELECT tenant_id AS tenantId, document_id AS documentId FROM knowledge_chunks
      WHERE id NOT IN (SELECT chunk_id FROM knowledge_embeddings WHERE model = ?)
      GROUP BY tenant_id, document_id ORDER BY RANDOM()
    `).all(model) as { tenantId: string; documentId: string }[];
  }

  public listPendingChunks(tenantId: string, documentId: string, model: string): { chunkId: number; title: string; text: string }[] {
    return this.db.prepare(`
      SELECT c.id AS chunkId, d.title AS title, c.content AS text
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.tenant_id = c.tenant_id AND d.document_id = c.document_id
      WHERE c.tenant_id = ? AND c.document_id = ?
        AND c.id NOT IN (SELECT chunk_id FROM knowledge_embeddings WHERE model = ?)
      ORDER BY c.chunk_index
    `).all(tenantId, documentId, model) as { chunkId: number; title: string; text: string }[];
  }

  /** Los fragmentos que ya no existen se saltean: el documento cambió mientras se calculaban. */
  public saveEmbeddings(model: string, rows: { chunkId: number; vector: Float32Array }[]): void {
    const save = this.db.prepare(
      'INSERT OR REPLACE INTO knowledge_embeddings (chunk_id, model, vector) SELECT id, ?, ? FROM knowledge_chunks WHERE id = ?'
    );
    this.db.transaction(() => {
      for (const { chunkId, vector } of rows) {
        save.run(model, Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength), chunkId);
      }
    })();
  }

  public listTenants(): string[] {
    return (this.db.prepare(
      'SELECT tenant_id AS id FROM knowledge_documents UNION SELECT tenant_id FROM document_drafts ORDER BY id'
    ).all() as { id: string }[])
      .map(row => row.id);
  }

  public deleteDocument(tenantId: string, documentId: string): boolean {
    return this.db.prepare(
      'DELETE FROM knowledge_documents WHERE tenant_id = ? AND document_id = ?'
    ).run(tenantId, documentId).changes > 0;
  }

  public getDocument(tenantId: string, documentId: string): StoredDocument | undefined {
    return this.db.prepare(`
      SELECT document_id AS documentId, title, content, strftime('%Y-%m-%dT%H:%M:%SZ', created_at) AS updatedAt
      FROM knowledge_documents WHERE tenant_id = ? AND document_id = ?
    `).get(tenantId, documentId) as StoredDocument | undefined;
  }

  public insertDraft(draft: { id: string; tenantId: string; filename: string; type: string; title: string; file: Buffer }): void {
    this.db.prepare(`
      INSERT INTO document_drafts (id, tenant_id, filename, type, title, file)
      VALUES (@id, @tenantId, @filename, @type, @title, @file)
    `).run(draft);
  }

  public listDrafts(tenantId: string): DraftSummary[] {
    return this.db.prepare(
      `SELECT ${DRAFT_COLUMNS} FROM document_drafts WHERE tenant_id = ? ORDER BY created_at, rowid`
    ).all(tenantId) as DraftSummary[];
  }

  public getDraft(tenantId: string, id: string): Draft | undefined {
    return this.db.prepare(
      `SELECT ${DRAFT_COLUMNS}, content FROM document_drafts WHERE tenant_id = ? AND id = ?`
    ).get(tenantId, id) as Draft | undefined;
  }

  public getDraftFile(tenantId: string, id: string): Buffer | undefined {
    const row = this.db.prepare('SELECT file FROM document_drafts WHERE tenant_id = ? AND id = ?').get(tenantId, id);
    return (row as { file: Buffer } | undefined)?.file;
  }

  public updateDraft(
    tenantId: string,
    id: string,
    changes: Partial<Pick<Draft, 'title' | 'content' | 'status' | 'note'>>
  ): void {
    const columns = (['title', 'content', 'status', 'note'] as const).filter(name => changes[name] !== undefined);
    this.db.prepare(
      `UPDATE document_drafts SET ${columns.map(name => `${name} = ?`).join(', ')} WHERE tenant_id = ? AND id = ?`
    ).run(...columns.map(name => changes[name]), tenantId, id);
  }

  public deleteDraft(tenantId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM document_drafts WHERE tenant_id = ? AND id = ?').run(tenantId, id).changes > 0;
  }

  /** Al arrancar no hay nada en proceso: lo que figure así quedó a medias. */
  public failInterruptedDrafts(note: string): void {
    this.db.prepare("UPDATE document_drafts SET status = 'error', note = ? WHERE status = 'processing'").run(note);
  }

  public close() {
    this.db.close();
  }
}

// Instancia compartida. Sin SQLITE_DB_PATH los documentos viven en memoria.
export const dbInstance = new VectorDatabase(process.env.SQLITE_DB_PATH || ':memory:');
