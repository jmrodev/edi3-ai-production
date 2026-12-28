import { dbInstance, type DocumentSummary, type RetrievedChunk, type VectorDatabase } from '../db.js';
import { createChunks } from '../chunking.js';
import { aiSettings } from './ai-settings.js';
import { createEmbeddingProvider, type EmbeddingInput, type EmbeddingProvider, type EmbeddingPurpose } from './embeddings.js';
import { BACKGROUND_QUERIES, isSmallTalk, keywordRelevance, semanticRelevance } from './relevance.js';

export interface SearchResult extends RetrievedChunk {
  score: number;
  matchedBy: ('keyword' | 'semantic')[];
}

/** Uso interno y de `medir`: la relevancia no se publica en la API. */
export interface Candidate extends SearchResult {
  /** Desde 1 se considera que tiene que ver con la pregunta. */
  relevance: number;
}

/** 'hybrid' = palabras + significado; 'keyword' = solo palabras. */
export type SearchMode = 'hybrid' | 'keyword';

const RRF_K = 60;

/** MIN_RELEVANCE: 1 por defecto. Más bajo deja pasar más fragmentos y 0 no descarta ninguno. */
export function minRelevanceFrom(env: NodeJS.ProcessEnv): number {
  const value = Number(env.MIN_RELEVANCE || 1);
  if (!Number.isFinite(value) || value < 0) throw new Error(`MIN_RELEVANCE inválido: ${env.MIN_RELEVANCE}`);
  return value;
}

export class KnowledgeService {
  /** Vectores de las preguntas de otros temas. Se piden una vez, junto con la primera búsqueda. */
  private background: Float32Array[] | null = null;

  constructor(
    private db: VectorDatabase,
    private embeddings: EmbeddingProvider | null,
    readonly minRelevance = 1
  ) {}

  public async indexDocument(tenantId: string, documentId: string, title: string, content: string) {
    const chunks = createChunks(content);
    const vectors = await this.tryEmbed(chunks.map(text => ({ text, title })), 'document');
    this.db.upsertDocument(
      tenantId, documentId, title, content, chunks,
      vectors && this.embeddings ? { model: this.embeddings.model, vectors } : undefined
    );
    return { chunksIndexed: chunks.length, searchMode: (vectors ? 'hybrid' : 'keyword') as SearchMode };
  }

  /** Los fragmentos que tienen que ver con la pregunta. Puede no haber ninguno. */
  public async search(tenantId: string, query: string, limit: number) {
    // Un saludo no gasta una consulta a Gemini.
    if (this.minRelevance > 0 && isSmallTalk(query)) {
      return { results: [], searchMode: (this.canEmbed ? 'hybrid' : 'keyword') as SearchMode };
    }
    const { candidates, searchMode } = await this.rank(tenantId, query, limit);
    const results: SearchResult[] = this.keepRelevant(query, candidates).slice(0, limit)
      .map(({ relevance, ...result }) => result);
    return { results, searchMode };
  }

  public keepRelevant(query: string, candidates: Candidate[]): Candidate[] {
    if (this.minRelevance === 0) return candidates;
    return isSmallTalk(query) ? [] : candidates.filter(c => c.relevance >= this.minRelevance);
  }

  /** Todos los candidatos en orden, también los que `search` descarta. */
  public async rank(tenantId: string, query: string, limit: number) {
    // Se piden más candidatos que el límite para que la fusión tenga de dónde elegir.
    const wanted = Math.max(limit * 4, 20);
    const vectors = await this.embedQuery(query);
    const keyword = this.db.searchByKeywords(tenantId, query, wanted, vectors ? this.embeddings?.model : undefined);
    const semantic = vectors && this.embeddings
      ? this.db.searchByVector(tenantId, this.embeddings.model, vectors.query, wanted)
      : [];

    // Reciprocal Rank Fusion: combina posiciones, porque BM25 y coseno no son comparables.
    const fused = new Map<number, Candidate>();
    const add = (row: RetrievedChunk, rank: number, matchedBy: 'keyword' | 'semantic', relevance: number) => {
      const { chunkId, documentId, title, chunkIndex, content } = row;
      const result = fused.get(chunkId)
        || { chunkId, documentId, title, chunkIndex, content, score: 0, matchedBy: [], relevance: -Infinity };
      result.score += 1 / (RRF_K + rank + 1);
      result.matchedBy.push(matchedBy);
      result.relevance = Math.max(result.relevance, relevance);
      fused.set(chunkId, result);
    };
    keyword.forEach((row, rank) => add(row, rank, 'keyword', keywordRelevance(row.coverage, row.embedded === 1)));
    semantic.forEach((row, rank) =>
      add(row, rank, 'semantic', semanticRelevance(row.similarity, row.vector, vectors!.background)));

    return {
      candidates: [...fused.values()].sort((a, b) => b.score - a.score),
      searchMode: (vectors ? 'hybrid' : 'keyword') as SearchMode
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

  private get canEmbed(): boolean {
    return this.embeddings !== null && this.embeddings.available?.() !== false;
  }

  private async embedQuery(query: string): Promise<{ query: Float32Array; background: Float32Array[] } | null> {
    const pending = this.background ? [] : BACKGROUND_QUERIES;
    const vectors = await this.tryEmbed([query, ...pending].map(text => ({ text })), 'query');
    if (!vectors) return null;
    const [first, ...rest] = vectors;
    this.background ??= rest;
    return { query: first!, background: this.background };
  }

  /** Si el motor de embeddings falla, se sigue con la búsqueda por palabras. */
  private async tryEmbed(inputs: EmbeddingInput[], purpose: EmbeddingPurpose): Promise<Float32Array[] | null> {
    if (!this.canEmbed) return null;
    try {
      return await this.embeddings!.embed(inputs, purpose);
    } catch (err: any) {
      console.warn('[rag] Embeddings no disponibles, se usa solo búsqueda por palabras:', err.message);
      return null;
    }
  }
}

export const knowledgeService = new KnowledgeService(
  dbInstance,
  createEmbeddingProvider(process.env, () => aiSettings.apiKey),
  minRelevanceFrom(process.env)
);
