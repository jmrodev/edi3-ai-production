import { randomUUID } from 'node:crypto';
import { dbInstance, type Draft, type VectorDatabase } from '../db.js';
import { MAX_REVIEWED_CONTENT } from '../schemas.js';
import { aiService } from './ai.js';
import { detectType, ExtractError, extractText, type ImageReader } from './extract.js';
import { knowledgeService, type KnowledgeService } from './knowledge.js';
import { usageService } from './usage.js';

export class DraftError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

/**
 * Archivos subidos que esperan revisión. No aparecen en ninguna búsqueda hasta que
 * una persona los aprueba; ahí se borra el original y queda solo el texto corregido.
 */
export class DraftService {
  /** De a un archivo por vez: el servidor puede tener un solo procesador. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private db: VectorDatabase, private knowledge: KnowledgeService, private readImage: ImageReader) {
    this.db.failInterruptedDrafts('El servicio se reinició mientras leía el archivo. Tocá Reintentar.');
  }

  create(tenantId: string, filename: string, file: Buffer): Draft {
    let type: string;
    try {
      type = detectType(file, filename);
    } catch (err: any) {
      throw new DraftError(415, 'UNSUPPORTED_FILE', err.message);
    }
    const id = randomUUID();
    const title = filename.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' ').trim().slice(0, 200) || 'Documento';
    this.db.insertDraft({ id, tenantId, filename, type, title, file });
    this.enqueue(tenantId, id);
    return this.get(tenantId, id);
  }

  list(tenantId: string) {
    return this.db.listDrafts(tenantId);
  }

  get(tenantId: string, id: string): Draft {
    const draft = this.db.getDraft(tenantId, id);
    if (!draft) throw new DraftError(404, 'NOT_FOUND', 'El borrador no existe.');
    return draft;
  }

  file(tenantId: string, id: string) {
    const { type } = this.get(tenantId, id);
    return { type, file: this.db.getDraftFile(tenantId, id)! };
  }

  update(tenantId: string, id: string, title: string, content: string): Draft {
    this.idle(tenantId, id);
    this.db.updateDraft(tenantId, id, { title, content, status: 'ready', note: null });
    return this.get(tenantId, id);
  }

  retry(tenantId: string, id: string): Draft {
    this.idle(tenantId, id);
    this.db.updateDraft(tenantId, id, { status: 'processing', note: null });
    this.enqueue(tenantId, id);
    return this.get(tenantId, id);
  }

  discard(tenantId: string, id: string): void {
    if (!this.db.deleteDraft(tenantId, id)) throw new DraftError(404, 'NOT_FOUND', 'El borrador no existe.');
  }

  /** Pasa el texto revisado a los documentos que se consultan. */
  async approve(tenantId: string, id: string, replace: boolean) {
    const draft = this.idle(tenantId, id);
    if (draft.title.length < 3 || draft.content.length < 10) {
      throw new DraftError(400, 'BAD_REQUEST', 'Falta completar el título o el texto.');
    }
    if (draft.content.length > MAX_REVIEWED_CONTENT) {
      throw new DraftError(400, 'BAD_REQUEST', `El texto supera los ${MAX_REVIEWED_CONTENT} caracteres. Dividilo en partes.`);
    }
    // Mismo título = mismo documento, aunque lo hayan corregido después de cargarlo.
    const existing = this.knowledge.findByTitle(tenantId, draft.title);
    if (existing && !replace) {
      throw new DraftError(409, 'ALREADY_EXISTS', 'Ya hay un documento con ese título en el grupo.');
    }
    const documentId = existing?.documentId ?? this.knowledge.freeDocumentId(tenantId, draft.title);
    const result = await this.knowledge.indexDocument(tenantId, documentId, draft.title, draft.content);
    this.db.deleteDraft(tenantId, id);
    return { documentId, ...result };
  }

  /** Espera a que termine lo que está en la cola. */
  whenIdle(): Promise<void> {
    return this.queue;
  }

  private idle(tenantId: string, id: string): Draft {
    const draft = this.get(tenantId, id);
    if (draft.status === 'processing') throw new DraftError(409, 'STILL_PROCESSING', 'Todavía se está leyendo el archivo.');
    return draft;
  }

  private enqueue(tenantId: string, id: string): void {
    // Se lee más tarde, pero el gasto es de la clave que subió el archivo.
    const app = usageService.currentApp;
    this.queue = this.queue.then(() => usageService.runAs(app, () => this.process(tenantId, id))).catch(err => {
      console.error('[rag] Error al procesar un borrador:', err.message);
    });
  }

  private async process(tenantId: string, id: string): Promise<void> {
    const draft = this.db.getDraft(tenantId, id);
    if (!draft) return; // Se descartó mientras esperaba.
    try {
      const { text, warning } = await extractText(
        this.db.getDraftFile(tenantId, id)!, draft.type, this.readImage,
        note => this.db.updateDraft(tenantId, id, { note })
      );
      this.db.updateDraft(tenantId, id, { status: 'ready', content: text, note: warning ?? null });
    } catch (err: any) {
      if (!(err instanceof ExtractError)) console.warn('[rag] No se pudo leer un archivo:', err.message);
      this.db.updateDraft(tenantId, id, {
        status: 'error',
        note: err instanceof ExtractError ? err.message : 'No se pudo leer el archivo. Probá de nuevo en un rato.'
      });
    }
  }
}

export const draftService = new DraftService(
  dbInstance, knowledgeService, (image, mimeType) => aiService.readImage(image, mimeType)
);
