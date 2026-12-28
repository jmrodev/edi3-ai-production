import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { dbInstance, type VectorDatabase } from '../db.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const LIST_TIMEOUT_MS = 10000;
/** Modelos de Gemini que no redactan texto. */
const NOT_TEXT = /embedding|image|tts|audio|live|robotics|computer-use/;

export const AiSettingsSchema = z.object({
  apiKey: z.string().trim().regex(/^[A-Za-z0-9_.-]{20,200}$/, 'La clave no tiene el formato esperado').optional(),
  model: z.string().regex(/^[a-z0-9.-]{3,80}$/, 'Modelo inválido').optional()
}).strict().refine(body => body.apiKey || body.model, 'Falta la clave o el modelo');

export class AiSettingsError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

/** Modelos de texto que la clave puede usar. Sirve además para comprobar la clave. */
async function listModels(apiKey: string): Promise<string[]> {
  const client = new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: { timeout: LIST_TIMEOUT_MS } });
  const names: string[] = [];
  try {
    for await (const model of await client.models.list({ config: { pageSize: 100 } })) {
      const name = (model.name || '').replace(/^models\//, '');
      if (name.startsWith('gemini') && !NOT_TEXT.test(name) && model.supportedActions?.includes('generateContent')) {
        names.push(name);
      }
    }
  } catch (err: any) {
    // El mensaje de Google no se reenvía ni se registra: puede repetir datos del pedido.
    if ([400, 401, 403].includes(err.status)) {
      throw new AiSettingsError(400, 'KEY_REJECTED', 'Google rechazó la clave.');
    }
    throw new AiSettingsError(424, 'PROVIDER_UNAVAILABLE', 'No se pudo consultar a Google. Probá de nuevo en un rato.');
  }
  return names.sort();
}

/** Clave y modelo de Gemini. Lo guardado por API tiene prioridad sobre el .env. */
export class AiSettings {
  constructor(private db: VectorDatabase) {}

  get apiKey(): string | undefined {
    return this.db.getSetting('gemini_api_key') || process.env.GEMINI_API_KEY || undefined;
  }

  get model(): string {
    return this.db.getSetting('gemini_model') || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  }

  /** Estado para mostrar. De la clave solo salen los últimos 4 caracteres. */
  async describe(known?: string[]) {
    const apiKey = this.apiKey;
    let models: string[] = known || [];
    let problem: string | null = null;
    if (apiKey && !known) {
      try {
        models = await listModels(apiKey);
      } catch (err: any) {
        problem = err.message;
      }
    }
    return {
      provider: 'gemini',
      model: this.model,
      keyConfigured: Boolean(apiKey),
      keyHint: apiKey ? apiKey.slice(-4) : null,
      keySource: this.db.getSetting('gemini_api_key') ? 'api' : apiKey ? 'env' : null,
      models,
      problem
    };
  }

  /** Guarda solo lo que Google acepta: la clave tiene que andar y el modelo existir para ella. */
  async update({ apiKey, model }: { apiKey?: string; model?: string }) {
    const effective = apiKey || this.apiKey;
    if (!effective) throw new AiSettingsError(400, 'KEY_MISSING', 'Primero hay que cargar la clave.');
    const models = await listModels(effective);
    if (model && !models.includes(model)) {
      throw new AiSettingsError(400, 'UNKNOWN_MODEL', 'Ese modelo no está disponible para la clave.');
    }
    this.db.saveSettings({
      ...(apiKey ? { gemini_api_key: apiKey } : {}),
      ...(model ? { gemini_model: model } : {})
    });
    return this.describe(models);
  }

  /** Vuelve a la clave y el modelo del .env. */
  async reset() {
    this.db.clearSettings();
    return this.describe();
  }
}

export const aiSettings = new AiSettings(dbInstance);
