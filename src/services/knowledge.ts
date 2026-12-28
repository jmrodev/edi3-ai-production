import { dbInstance, type DocumentSummary, type RetrievedChunk, type VectorDatabase } from '../db.js';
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
    return this.db.listDocuments(tenantId);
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
