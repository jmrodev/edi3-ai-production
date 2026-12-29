import { AsyncLocalStorage } from 'node:async_hooks';
import type { AppKey } from '../auth.js';
import { dbInstance, type AppLimits, type UsageTotals, type VectorDatabase } from '../db.js';
import { metricsService } from './metrics.js';

/** Trabajo del propio servicio, como completar la búsqueda por significado. No es de ninguna clave. */
export const SERVICE_APP = 'servicio';
/** Pedidos sin clave, cuando el servicio no tiene API_KEYS. */
export const OPEN_APP = 'sin-clave';

/**
 * Dólares por millón de tokens [entrada, salida], uso pago común. Se compara el comienzo del nombre.
 * Revisado el 28/12/2026 en https://ai.google.dev/gemini-api/docs/pricing. 3.8 y 3.6 ya llevan
 * el precio que rige desde el 1/1/2027.
 */
const PRICES: [string, number, number][] = [
  ['gemini-embedding', 0.2, 0],
  ['gemini-2.5-flash-lite', 0.1, 0.4],
  ['gemini-3.1-flash-lite', 0.25, 1.5],
  ['gemini-3.5-flash-lite', 0.3, 2.5],
  ['gemini-3-flash', 0.5, 3],
  ['gemini-3.6-flash', 1.5, 7.5],
  ['gemini-3.8-flash', 1.5, 7.5],
  ['gemini-4-hydrogen', 1.5, 7.5],
  ['gemini-helium', 1.5, 7.5],
  ['gemini-3.1-pro', 2, 12],
  ['gemini-4-neon', 3, 15]
];
/** Un modelo que no está en la lista se cuenta como el más caro: el tope tiene que frenar antes, no después. */
const UNKNOWN_PRICE: [number, number] = [4, 20];

export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  if (!model.startsWith('gemini')) return 0; // Ollama corre en la propia máquina.
  const [, input, output] = PRICES.find(([name]) => model.startsWith(name)) ?? ['', ...UNKNOWN_PRICE];
  return (tokensIn * input + tokensOut * output) / 1e6;
}

/** Aproximado, para cuando el motor no informa cuántos usó. */
export const estimateTokens = (text = '') => Math.ceil(text.length / 4);

export class LimitError extends Error {
  readonly statusCode = 429;
  readonly code = 'LIMIT_REACHED';
}

const NO_USAGE: UsageTotals = { queries: 0, notFound: 0, rejected: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };
const NO_LIMITS: AppLimits = { name: null, dailyQueries: null, monthlyUsd: null };

/** El día y el mes cambian a la medianoche de Argentina, salvo que TZ diga otra zona. */
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.TZ || 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
});

export class UsageService {
  private context = new AsyncLocalStorage<string>();

  constructor(private db: VectorDatabase, private now: () => Date = () => new Date()) {}

  /** Lo que gaste `task`, también más tarde, se anota a nombre de esa clave. */
  runAs<T>(app: string, task: () => T): T {
    return this.context.run(app, task);
  }

  get currentApp(): string {
    return this.context.getStore() ?? SERVICE_APP;
  }

  recordModel(model: string, tokensIn: number, tokensOut: number): void {
    const cost = costUsd(model, tokensIn, tokensOut);
    metricsService.recordTokens(tokensIn, tokensOut, cost);
    this.add(this.currentApp, { tokensIn, tokensOut, costUsd: cost });
  }

  /** Cuenta una consulta, o la rechaza si la clave llegó a uno de sus topes. */
  admitQuery(app: string): void {
    this.admitSpending(app);
    const limit = this.db.getLimits(app)?.dailyQueries;
    if (limit != null && this.totals(app, this.today).queries >= limit) {
      this.reject(app, `Esta clave llegó a su tope de ${limit} consultas por día. Se renueva a la medianoche.`);
    }
    this.add(app, { queries: 1 });
  }

  /** Lo que ya está en curso termina, así que el gasto puede pasarse por esos últimos pedidos. */
  admitSpending(app: string): void {
    const limit = this.db.getLimits(app)?.monthlyUsd;
    if (limit != null && this.totals(app, this.month).costUsd >= limit) {
      this.reject(app, `Esta clave llegó a su tope de gasto de US$ ${limit} por mes. Se renueva el día 1.`);
    }
  }

  recordNotFound(app: string): void {
    this.add(app, { notFound: 1 });
  }

  saveLimits(app: string, limits: AppLimits): void {
    this.db.saveLimits(app, limits);
  }

  /** Las claves vigentes y, además, lo que haya tenido uso este mes. */
  describe(keys: AppKey[]) {
    const today = this.db.usageByApp(this.today);
    const month = this.db.usageByApp(this.month);
    const known = new Map(keys.map(key => [key.app, key]));
    return {
      day: this.today,
      apps: [...new Set([...known.keys(), ...month.keys()])].map(app => ({
        app,
        kind: known.has(app) ? 'key' : app === SERVICE_APP ? 'service' : app === OPEN_APP ? 'open' : 'removed',
        keyHint: known.get(app)?.keyHint ?? null,
        projects: known.get(app)?.projects ?? [],
        readOnly: known.get(app)?.readOnly ?? false,
        ...(this.db.getLimits(app) ?? NO_LIMITS),
        today: today.get(app) ?? NO_USAGE,
        month: month.get(app) ?? NO_USAGE
      }))
    };
  }

  private get today(): string {
    return dayFormat.format(this.now());
  }

  private get month(): string {
    return this.today.slice(0, 7);
  }

  private totals(app: string, period: string): UsageTotals {
    return this.db.usageByApp(period).get(app) ?? NO_USAGE;
  }

  private reject(app: string, message: string): never {
    this.add(app, { rejected: 1 });
    throw new LimitError(message);
  }

  /** No poder anotar (disco lleno) no puede dejar sin respuesta a quien pregunta. */
  private add(app: string, changes: Partial<UsageTotals>): void {
    try {
      this.db.addUsage(this.today, app, changes);
    } catch (err: any) {
      console.error('[rag] No se pudo anotar el uso:', err.message);
    }
  }
}

export const usageService = new UsageService(dbInstance);
