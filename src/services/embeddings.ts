import { GoogleGenAI } from '@google/genai';
import { estimateTokens, usageService } from './usage.js';

export type EmbeddingPurpose = 'query' | 'document';

export interface EmbeddingInput {
  text: string;
  title?: string;
}

export interface EmbeddingProvider {
  /** Identifica el espacio vectorial: solo se comparan vectores del mismo modelo. */
  readonly model: string;
  /** Cuánto se tiene que despegar una pregunta del ruido, si este modelo no usa el valor general. */
  readonly minDeviations?: number;
  /** false: todavía no se puede usar (falta la clave). */
  available?(): boolean;
  /** Milisegundos que el motor pidió esperar antes del próximo pedido. */
  waitMs?(): number;
  /** Olvida la espera pedida: cambió la clave. */
  resume?(): void;
  embed(inputs: EmbeddingInput[], purpose: EmbeddingPurpose): Promise<Float32Array[]>;
}

const TIMEOUT_MS = 20000;
/** Quien pregunta está esperando: si Gemini demora, se responde con la búsqueda por palabras. */
const QUERY_TIMEOUT_MS = 4000;
export const BATCH_SIZE = 50;

/** Formato de recuperación que documentan gemini-embedding-2 y embeddinggemma. */
function withTaskPrefix(input: EmbeddingInput, purpose: EmbeddingPurpose): string {
  return purpose === 'query'
    ? `task: search result | query: ${input.text}`
    : `title: ${input.title || 'none'} | text: ${input.text}`;
}

/** Normaliza a longitud 1 para que el producto punto sea la similitud coseno. */
function toUnitVector(values: number[] | undefined): Float32Array {
  if (!values || values.length === 0) throw new Error('El motor devolvió un vector vacío');
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('El motor devolvió un vector inválido');
  return Float32Array.from(values, v => v / norm);
}

async function embedInBatches(
  texts: string[],
  embedBatch: (batch: string[]) => Promise<(number[] | undefined)[]>
): Promise<Float32Array[]> {
  const vectors: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const result = await embedBatch(batch);
    if (result.length !== batch.length) {
      throw new Error(`Se pidieron ${batch.length} vectores y llegaron ${result.length}`);
    }
    vectors.push(...result.map(toUnitVector));
  }
  return vectors;
}

/** Cuánto pide esperar Google en un 429: viene en el cuerpo del error, como "retryDelay": "34.07s". */
function requestedDelayMs(error: unknown): number {
  const seconds = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(String((error as Error)?.message))?.[1];
  return seconds ? Math.ceil(Number(seconds) * 1000) : 0;
}

class GeminiEmbeddings implements EmbeddingProvider {
  readonly model = 'gemini-embedding-2';
  /** Medido con `medir`: las respuestas correctas dieron 3,3 o más, y otros temas hasta 1,7 (los saludos se descartan aparte). */
  readonly minDeviations = 2.2;
  private pausedUntil = 0;

  constructor(private apiKey: () => string | undefined) {}

  waitMs() {
    return Math.max(0, this.pausedUntil - Date.now());
  }

  resume() {
    this.pausedUntil = 0;
  }

  available() {
    return Boolean(this.apiKey());
  }

  embed(inputs: EmbeddingInput[], purpose: EmbeddingPurpose) {
    return embedInBatches(inputs.map(i => withTaskPrefix(i, purpose)), async batch => {
      if (this.waitMs() > 0) throw new Error(`Gemini pidió esperar ${Math.ceil(this.waitMs() / 1000)} s más`);
      const timeout = purpose === 'query' ? QUERY_TIMEOUT_MS : TIMEOUT_MS;
      const client = new GoogleGenAI({ apiKey: this.apiKey()!, httpOptions: { timeout } });
      const response = await client.models.embedContent({
        model: this.model,
        // Un Content por texto: con strings sueltos este modelo devuelve un único vector agregado.
        contents: batch.map(text => ({ parts: [{ text }] })),
        config: { outputDimensionality: 768 }
      }).catch(error => {
        this.pausedUntil = Math.max(this.pausedUntil, Date.now() + requestedDelayMs(error));
        throw error;
      });
      usageService.recordModel(
        this.model, response.usageMetadata?.promptTokenCount || estimateTokens(batch.join('')), 0
      );
      return (response.embeddings || []).map(e => e.values);
    });
  }
}

class OllamaEmbeddings implements EmbeddingProvider {
  readonly model: string;

  constructor(private url: string, model: string) {
    this.model = model;
  }

  embed(inputs: EmbeddingInput[], purpose: EmbeddingPurpose) {
    const texts = this.model.startsWith('embeddinggemma')
      ? inputs.map(i => withTaskPrefix(i, purpose))
      : inputs.map(i => (i.title ? `${i.title}\n${i.text}` : i.text));

    return embedInBatches(texts, async batch => {
      const response = await fetch(`${this.url}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ model: this.model, input: batch })
      });
      if (!response.ok) throw new Error(`Ollama respondió ${response.status}`);
      const data = await response.json() as { embeddings?: number[][] };
      return data.embeddings || [];
    });
  }
}

/**
 * EMBEDDINGS_PROVIDER: gemini | ollama | none.
 * Sin definir: gemini si hay GEMINI_API_KEY; si no, solo búsqueda por palabras.
 */
export function createEmbeddingProvider(
  env: NodeJS.ProcessEnv = process.env,
  apiKey: () => string | undefined = () => env.GEMINI_API_KEY
): EmbeddingProvider | null {
  // Sin EMBEDDINGS_PROVIDER se usa Gemini apenas haya clave, aunque se cargue después.
  const provider = env.EMBEDDINGS_PROVIDER || 'gemini';
  switch (provider) {
    case 'none':
      return null;
    case 'gemini':
      return new GeminiEmbeddings(apiKey);
    case 'ollama':
      return new OllamaEmbeddings(
        env.OLLAMA_URL || 'http://127.0.0.1:11434',
        env.OLLAMA_EMBEDDING_MODEL || 'embeddinggemma'
      );
    default:
      throw new Error(`EMBEDDINGS_PROVIDER inválido: ${provider}`);
  }
}
