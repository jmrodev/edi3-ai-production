import { dbInstance, type DocumentSummary, type RetrievedChunk, type StoredDocument, type VectorDatabase } from '../db.js';
import { BATCH_SIZE } from './embeddings.js';
import { createChunks } from '../chunking.js';
import { aiSettings } from './ai-settings.js';
import { createEmbeddingProvider, type EmbeddingInput, type EmbeddingProvider, type EmbeddingPurpose } from './embeddings.js';

export interface SearchResult extends RetrievedChunk {
  score: number;
  matchedBy: ('keyword' | 'semantic')[];
}

/** 'hybrid' = palabras + significado; 'keyword' = solo palabras. */
export type SearchMode = 'hybrid' | 'keyword';

const RRF_K = 60;

export class KnowledgeService {
  constructor(private db: VectorDatabase, private embeddings: EmbeddingProvider | null) {}

  public async indexDocument(tenantId: string, documentId: string, title: string, content: string) {
    const chunks = createChunks(content);
    const vectors = await this.tryEmbed(chunks.map(text => ({ text, title })), 'document');
    this.db.upsertDocument(
      tenantId, documentId, title, content, chunks,
      vectors && this.embeddings ? { model: this.embeddings.model, vectors } : undefined
    );
    if (!vectors) {
      if (!this.embeddings?.waitMs?.()) this.failures++;
      this.scheduleRetry();
    }
    return { chunksIndexed: chunks.length, searchMode: (vectors ? 'hybrid' : 'keyword') as SearchMode };
  }

  public async search(tenantId: string, query: string, limit: number) {
    // Se piden más candidatos que el límite para que la fusión tenga de dónde elegir.
    const candidates = Math.max(limit * 4, 20);
    const keyword = this.db.searchByKeywords(tenantId, query, candidates);
    const queryVector = (await this.tryEmbed([{ text: query }], 'query'))?.[0];
    const semantic = queryVector && this.embeddings
      ? this.db.searchByVector(tenantId, this.embeddings.model, queryVector, candidates)
      : [];

    // Reciprocal Rank Fusion: combina posiciones, porque BM25 y coseno no son comparables.
    const fused = new Map<number, SearchResult>();
    const add = (rows: RetrievedChunk[], matchedBy: 'keyword' | 'semantic') => rows.forEach((row, rank) => {
      const result = fused.get(row.chunkId) || { ...row, score: 0, matchedBy: [] };
      result.score += 1 / (RRF_K + rank + 1);
      result.matchedBy.push(matchedBy);
      fused.set(row.chunkId, result);
    });
    add(keyword, 'keyword');
    add(semantic, 'semantic');

    return {
      results: [...fused.values()].sort((a, b) => b.score - a.score).slice(0, limit),
      searchMode: (queryVector ? 'hybrid' : 'keyword') as SearchMode
    };
  }

  public listDocuments(tenantId: string): DocumentSummary[] {
    return this.db.listDocuments(tenantId, this.activeModel);
  }

  /** Primera espera entre reintentos; se duplica con cada falla seguida. */
  public backoffMs = 5000;
  private autoComplete = false;
  private completing = false;
  private completeAgain = false;
  private failures = 0;
  private retryTimer: NodeJS.Timeout | undefined;
  /** Fragmentos que el motor rechazó de forma definitiva. */
  private rejected = new Set<number>();

  private get activeModel(): string | null {
    return this.embeddings && this.embeddings.available?.() !== false ? this.embeddings.model : null;
  }

  /** Desde acá, lo que quede sin vectores se completa solo. */
  public startCompleting(): void {
    this.autoComplete = true;
    this.retryNow();
  }

  public stopCompleting(): void {
    this.autoComplete = false;
    clearTimeout(this.retryTimer);
  }

  /** Cambió la clave del motor: lo que se sabía de la anterior no vale. */
  public retryNow(): void {
    this.embeddings?.resume?.();
    this.failures = 0;
    this.rejected.clear();
    this.scheduleRetry();
  }

  /**
   * Google puede pedir una espera corta aunque se haya agotado el cupo del día,
   * así que se respeta como mínimo, y si sigue fallando se espera cada vez más.
   */
  private scheduleRetry(): void {
    if (!this.autoComplete) return;
    const backoff = this.failures && Math.min(this.backoffMs * 2 ** (this.failures - 1), MAX_BACKOFF_MS);
    const wait = Math.max(this.embeddings?.waitMs?.() ?? 0, backoff) * (1 + Math.random() / 10);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.completePending().catch(err => console.error('[rag] Error al completar la búsqueda por significado:', err.message));
    }, Math.min(wait, MAX_TIMER_MS));
    this.retryTimer.unref();
  }

  /** Calcula los vectores que faltan: el motor no respondió al cargar el documento, o se cambió de motor. */
  public async completePending(): Promise<void> {
    const model = this.activeModel;
    if (!model) return;
    if (this.completing) {
      this.completeAgain = true; // La vuelta en curso ya armó su lista.
      return;
    }
    this.completing = true;
    try {
      for (const { tenantId, documentId } of this.db.listPendingDocuments(model)) {
        const chunks = this.db.listPendingChunks(tenantId, documentId, model).filter(c => !this.rejected.has(c.chunkId));
        // Se guarda de a tandas: un documento largo avanza aunque no entre entero en el límite por minuto.
        for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
          const batch = chunks.slice(i, i + BATCH_SIZE);
          try {
            const vectors = await this.embeddings!.embed(batch, 'document');
            this.db.saveEmbeddings(model, batch.map(({ chunkId }, n) => ({ chunkId, vector: vectors[n]! })));
            this.failures = 0;
          } catch (err: any) {
            console.warn('[rag] No se pudo completar la búsqueda por significado:', err.message);
            if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
              for (const { chunkId } of batch) this.rejected.add(chunkId); // Pedir lo mismo daría el mismo error.
              continue;
            }
            this.failures++;
            this.scheduleRetry();
            return;
          }
        }
      }
    } finally {
      this.completing = false;
      if (this.completeAgain) this.scheduleRetry();
      this.completeAgain = false;
    }
  }

  public getDocument(tenantId: string, documentId: string): StoredDocument | undefined {
    return this.db.getDocument(tenantId, documentId);
  }

  /** El título puede cambiar después de cargado, así que no alcanza con comparar el documentId. */
  public findByTitle(tenantId: string, title: string): DocumentSummary | undefined {
    const key = titleKey(title);
    return this.listDocuments(tenantId).find(doc => titleKey(doc.title) === key);
  }

  /** true si ese título pasaría a ser el de otro documento. Los repetidos de antes se pueden seguir corrigiendo. */
  public titleTaken(tenantId: string, current: StoredDocument, title: string): boolean {
    return titleKey(title) !== titleKey(current.title) && this.findByTitle(tenantId, title) !== undefined;
  }

  /** Un documentId legible, sacado del título, que no use ningún otro documento. */
  public freeDocumentId(tenantId: string, title: string): string {
    const base = titleKey(title).replace(/[^a-z0-9]+/g, '-').slice(0, 64).padEnd(2, '-');
    let id = base;
    for (let n = 2; this.db.getDocument(tenantId, id); n++) id = `${base.slice(0, 58)}-${n}`;
    return id;
  }

  public listTenants(): string[] {
    return this.db.listTenants();
  }

  public deleteDocument(tenantId: string, documentId: string): boolean {
    return this.db.deleteDocument(tenantId, documentId);
  }

  /** Si el motor de embeddings falla, se sigue con la búsqueda por palabras. */
  private async tryEmbed(inputs: EmbeddingInput[], purpose: EmbeddingPurpose): Promise<Float32Array[] | null> {
    if (!this.embeddings || this.embeddings.available?.() === false) return null;
    try {
      return await this.embeddings.embed(inputs, purpose);
    } catch (err: any) {
      console.warn('[rag] Embeddings no disponibles, se usa solo búsqueda por palabras:', err.message);
      return null;
    }
  }
}

export const knowledgeService = new KnowledgeService(
  dbInstance,
  createEmbeddingProvider(process.env, () => aiSettings.apiKey)
);

const MAX_BACKOFF_MS = 10 * 60 * 1000;
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;

/** Dos títulos son el mismo aunque cambien tildes, mayúsculas o signos. */
function titleKey(title: string): string {
  return title.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}
