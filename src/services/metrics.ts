export interface MetricsTracker {
  requestsTotal: number;
  tokensInEstimated: number;
  tokensOutEstimated: number;
  costEstimateUsd: number;
  engineUsage: {
    ollama: number;
    gemini: number;
    fallback: number;
  };
}

export class MetricsService {
  private startTime = Date.now();
  private metrics: MetricsTracker = {
    requestsTotal: 0,
    tokensInEstimated: 0,
    tokensOutEstimated: 0,
    costEstimateUsd: 0.0,
    engineUsage: {
      ollama: 0,
      gemini: 0,
      fallback: 0
    }
  };

  public recordRequest(endpoint: string) {
    this.metrics.requestsTotal += 1;
  }

  /** Qué motor respondió cada consulta. */
  public recordEngine(engine: string) {
    const name = engine.startsWith('ollama') ? 'ollama' : engine.startsWith('gemini') ? 'gemini' : 'fallback';
    this.metrics.engineUsage[name] += 1;
  }

  /** Suma de todas las claves desde que arrancó. Lo guardado por clave está en usage.ts. */
  public recordTokens(tokensIn: number, tokensOut: number, costUsd: number) {
    this.metrics.tokensInEstimated += tokensIn;
    this.metrics.tokensOutEstimated += tokensOut;
    this.metrics.costEstimateUsd += costUsd;
  }

  public getMetrics() {
    return {
      uptimeSeconds: Math.floor((Date.now() - this.startTime) / 1000),
      requestsTotal: this.metrics.requestsTotal,
      tokensInEstimated: this.metrics.tokensInEstimated,
      tokensOutEstimated: this.metrics.tokensOutEstimated,
      costEstimateUsd: Number(this.metrics.costEstimateUsd.toFixed(6)),
      engineUsage: {
        ollama: this.metrics.engineUsage.ollama,
        gemini: this.metrics.engineUsage.gemini,
        fallback: this.metrics.engineUsage.fallback
      }
    };
  }

  public maskPII(text: string): string {
    // Ofusca teléfonos E.164: +5492494112233 -> +549*****2233
    return text.replace(/(\+\d{3,4})\d{4,8}(\d{4})/g, '$1*****$2');
  }
}

export const metricsService = new MetricsService();
