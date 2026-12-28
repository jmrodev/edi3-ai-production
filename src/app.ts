import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { ZodError } from 'zod';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { 
  InboundMessageRequestSchema,
  KnowledgeDocumentRequestSchema,
  TenantQuerySchema,
  DocumentParamsSchema,
  SearchRequestSchema,
  AskRequestSchema,
  DraftParamsSchema,
  DraftUploadQuerySchema,
  DraftUpdateSchema,
  DraftApproveQuerySchema
} from './schemas.js';
import { aiSettings, AiSettingsError, AiSettingsSchema } from './services/ai-settings.js';
import { ApiKeys } from './auth.js';
import type { StoredDocument } from './db.js';
import { DEMO_PAGE, DEMO_PAGE_HEADERS } from './demo-page.js';
import { DraftError, draftService } from './services/drafts.js';
import { knowledgeService } from './services/knowledge.js';
import { aiService } from './services/ai.js';
import type { AIAnalysisResult, InferenceUnavailable } from './services/ai.js';
import { metricsService } from './services/metrics.js';

const startTime = Date.now();

/** Endpoints accesibles sin clave aunque API_KEYS esté configurado. */
const PUBLIC_PATHS = new Set(['/health', '/probar']);

/** Lo que puede usar una clave de solo lectura, además de consultar por GET. Lo que no está acá, se rechaza. */
const READ_ROUTES = new Set([
  '/api/v1/knowledge/search', '/api/v1/ask', '/api/v1/inbound-message', '/api/v1/patient-message'
]);
/** Los borradores todavía no están aprobados: no los ve una app que solo consulta. */
const DRAFTS_ROUTE = '/api/v1/drafts';

const MAX_FILE_BYTES = 14 * 1024 * 1024; // En base64 crece un tercio, y Gemini admite 20 MB por pedido.
const MAX_TEXT_BYTES = 3 * 1024 * 1024;

function apiKeyFrom(headers: Record<string, unknown>): string | undefined {
  const bearer = /^Bearer (.+)$/i.exec(String(headers.authorization || ''))?.[1];
  return bearer?.trim() || (typeof headers['x-api-key'] === 'string' ? headers['x-api-key'] : undefined);
}

function badRequest(reply: FastifyReply, error: ZodError) {
  return reply.status(400).send({
    error: 'BAD_REQUEST',
    message: error.issues.map(i => i.message).join(', ')
  });
}

export function buildApp() {
  const apiKeys = new ApiKeys(process.env.API_KEYS);

  const app = Fastify({
    logger: false,
    bodyLimit: 1048576
  });

  app.register(cors, { origin: true });

  // Rate Limiting: RATE_LIMIT_MAX peticiones por minuto por IP (120 por defecto) para frenar DoS / Denial of Wallet
  app.register(rateLimit, {
    max: Number(process.env.RATE_LIMIT_MAX) || 120,
    timeWindow: '1 minute',
    errorResponseBuilder: (_request: any, context: any) => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: `Límite de tasa excedido. Máximo permitido: ${context.max} peticiones por ${context.after}.`
    })
  });

  // Hook global de observabilidad
  app.addHook('onRequest', async (request) => {
    metricsService.recordRequest(request.url);
  });

  const forbidden = (reply: FastifyReply, message: string) => reply.status(403).send({ error: 'FORBIDDEN', message });

  /** true si la clave no tiene acceso al tenantId que viene en el pedido. */
  const outsideTenant = (tenants: Set<string>, source: unknown) => {
    const tenantId = (source as { tenantId?: unknown } | null | undefined)?.tenantId;
    return tenantId !== undefined && !ApiKeys.allows(tenants, String(tenantId));
  };

  // La clave se comprueba antes de recibir el cuerpo: sin permiso no se sube ningún archivo.
  app.addHook('preParsing', async (request, reply) => {
    const route = request.routeOptions.url || '';
    const key = apiKeyFrom(request.headers);
    const tenants = apiKeys.tenantsFor(key);
    const isAdmin = route.startsWith('/api/v1/admin/');

    if (apiKeys.enabled && !PUBLIC_PATHS.has(route)) {
      if (!tenants) {
        return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Clave de API ausente o inválida.' });
      }
      const reads = ['GET', 'HEAD'].includes(request.method) || READ_ROUTES.has(route);
      if (!apiKeys.canWrite(key) && (!reads || isAdmin || route.startsWith(DRAFTS_ROUTE))) {
        return forbidden(reply, 'La clave es de solo lectura.');
      }
      if (outsideTenant(tenants, request.query)) return forbidden(reply, 'La clave no tiene acceso a ese tenantId.');
    }
    // La configuración vale para todos los proyectos: pide una clave con '*', y sin API_KEYS no existe.
    if (isAdmin && !tenants?.has('*')) {
      return forbidden(reply, 'Hace falta una clave con acceso a todos los proyectos.');
    }
  });

  app.addHook('preHandler', async (request, reply) => {
    const tenants = apiKeys.tenantsFor(apiKeyFrom(request.headers));
    if (tenants && outsideTenant(tenants, request.body)) return forbidden(reply, 'La clave no tiene acceso a ese tenantId.');
  });

  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof AiSettingsError || error instanceof DraftError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.message });
    }
    if (error.statusCode === 429) {
      return reply.status(429).send({
        error: 'TOO_MANY_REQUESTS',
        message: error.message || 'Límite de peticiones excedido.'
      });
    }

    if (error.statusCode === 413) {
      return reply.status(413).send({
        error: 'PAYLOAD_TOO_LARGE',
        message: `El pedido es demasiado grande. Los archivos pueden tener hasta ${MAX_FILE_BYTES / 1024 / 1024} MB.`
      });
    }

    if (error.validation || error.statusCode === 400 || (error.message && error.message.includes('JSON'))) {
      // Sanitización de PII y secrets en respuestas de error
      const safeMsg = metricsService.maskPII(error.message || 'Payload malformado o validación fallida.');
      return reply.status(400).send({
        error: 'BAD_REQUEST',
        message: safeMsg
      });
    }
    reply.status(error.statusCode || 500).send({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Error interno del servidor.'
    });
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      uptime: Math.floor((Date.now() - startTime) / 1000)
    };
  });

  // Página para probar el servicio a mano. No contiene claves ni datos.
  app.get('/probar', async (_request, reply) => reply.headers(DEMO_PAGE_HEADERS).send(DEMO_PAGE));

  // GET /metrics (Observabilidad & Producción - US-007)
  app.get('/metrics', async () => {
    return metricsService.getMetrics();
  });

  // Qué puede hacer la clave: con esto la página no pide escribir el proyecto.
  app.get('/api/v1/me', async (request) => {
    const key = apiKeyFrom(request.headers);
    const tenants = apiKeys.tenantsFor(key);
    const all = !tenants || tenants.has('*');
    const canWrite = apiKeys.canWrite(key);
    return {
      admin: Boolean(tenants?.has('*')) && canWrite,
      canWrite,
      projects: [...new Set(all ? [...knowledgeService.listTenants(), ...apiKeys.knownTenants] : tenants)].sort()
    };
  });

  // Clave y modelo de Gemini. La clave entra, pero no vuelve a salir.
  app.get('/api/v1/admin/ai', async () => aiSettings.describe());

  app.put('/api/v1/admin/ai', async (request, reply) => {
    const body = AiSettingsSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, body.error);
    const settings = await aiSettings.update(body.data);
    knowledgeService.retryNow();
    return settings;
  });

  app.delete('/api/v1/admin/ai', async () => {
    const settings = await aiSettings.reset();
    knowledgeService.retryNow();
    return settings;
  });

  // Ingestión dinámica de RAG (Vector Database con aislamiento multitenant)
  app.post('/api/v1/knowledge/documents', async (request, reply) => {
    const parseResult = KnowledgeDocumentRequestSchema.safeParse(request.body);
    if (!parseResult.success) return badRequest(reply, parseResult.error);

    const { tenantId, documentId, title, content } = parseResult.data;
    const { chunksIndexed, searchMode } = await knowledgeService.indexDocument(tenantId, documentId, title, content);

    return reply.status(201).send({ status: 'indexed', documentId, chunksIndexed, searchMode });
  });

  app.get('/api/v1/knowledge/documents', async (request, reply) => {
    const query = TenantQuerySchema.safeParse(request.query);
    if (!query.success) return badRequest(reply, query.error);
    return { documents: knowledgeService.listDocuments(query.data.tenantId) };
  });

  /** Lo que comparten las rutas de un documento en uso: validar su id y el grupo, y que exista. */
  const documentRoute = (
    method: 'GET' | 'PUT' | 'DELETE',
    handler: (tenantId: string, document: StoredDocument, request: FastifyRequest, reply: FastifyReply) => unknown
  ) => app.route({
    method,
    url: '/api/v1/knowledge/documents/:documentId',
    bodyLimit: MAX_TEXT_BYTES,
    handler: async (request, reply) => {
      const params = DocumentParamsSchema.safeParse(request.params);
      if (!params.success) return badRequest(reply, params.error);
      const query = TenantQuerySchema.safeParse(request.query);
      if (!query.success) return badRequest(reply, query.error);
      const document = knowledgeService.getDocument(query.data.tenantId, params.data.documentId);
      if (!document) return reply.status(404).send({ error: 'NOT_FOUND', message: 'El documento no existe.' });
      return handler(query.data.tenantId, document, request, reply);
    }
  });

  documentRoute('GET', (_tenantId, document) => document);
  documentRoute('PUT', async (tenantId, document, request, reply) => {
    const body = DraftUpdateSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, body.error);
    const { title, content } = body.data;
    if (knowledgeService.titleTaken(tenantId, document, title)) {
      return reply.status(409).send({ error: 'ALREADY_EXISTS', message: 'Ya hay otro documento con ese título en el grupo.' });
    }
    const { documentId } = document;
    return { status: 'indexed', documentId, ...await knowledgeService.indexDocument(tenantId, documentId, title, content) };
  });
  documentRoute('DELETE', (tenantId, document, _request, reply) => {
    knowledgeService.deleteDocument(tenantId, document.documentId);
    return reply.status(204).send();
  });

  // Archivos: se suben, se les saca el texto en segundo plano y una persona lo revisa antes de usarlo
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.post(DRAFTS_ROUTE, { bodyLimit: MAX_FILE_BYTES }, async (request, reply) => {
    const query = DraftUploadQuerySchema.safeParse(request.query);
    if (!query.success) return badRequest(reply, query.error);
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      return reply.status(400).send({
        error: 'BAD_REQUEST', message: 'Falta el archivo. Va en el cuerpo, con Content-Type: application/octet-stream.'
      });
    }
    return reply.status(202).send(draftService.create(query.data.tenantId, query.data.filename, request.body));
  });

  app.get(DRAFTS_ROUTE, async (request, reply) => {
    const query = TenantQuerySchema.safeParse(request.query);
    if (!query.success) return badRequest(reply, query.error);
    return { drafts: draftService.list(query.data.tenantId) };
  });

  /** Valida lo que comparten las rutas de un borrador: su id y el grupo. */
  const draftRoute = (
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    suffix: string,
    handler: (tenantId: string, draftId: string, request: FastifyRequest, reply: FastifyReply) => unknown,
    querySchema: typeof TenantQuerySchema | typeof DraftApproveQuerySchema = TenantQuerySchema
  ) => app.route({
    method,
    url: `${DRAFTS_ROUTE}/:draftId${suffix}`,
    bodyLimit: MAX_TEXT_BYTES,
    handler: async (request, reply) => {
      const params = DraftParamsSchema.safeParse(request.params);
      if (!params.success) return badRequest(reply, params.error);
      const query = querySchema.safeParse(request.query);
      if (!query.success) return badRequest(reply, query.error);
      return handler(query.data.tenantId, params.data.draftId, request, reply);
    }
  });

  draftRoute('GET', '', (tenantId, id) => draftService.get(tenantId, id));
  draftRoute('GET', '/file', (tenantId, id, _request, reply) => {
    const { type, file } = draftService.file(tenantId, id);
    return reply.headers({
      'Content-Type': type, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff'
    }).send(file);
  });
  draftRoute('PUT', '', (tenantId, id, request, reply) => {
    const body = DraftUpdateSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, body.error);
    return draftService.update(tenantId, id, body.data.title, body.data.content);
  });
  draftRoute('POST', '/retry', (tenantId, id, _request, reply) => reply.status(202).send(draftService.retry(tenantId, id)));
  draftRoute('POST', '/approve', async (tenantId, id, request, reply) => {
    const replace = (request.query as { replace?: string }).replace === 'true';
    return reply.status(201).send({ status: 'indexed', ...await draftService.approve(tenantId, id, replace) });
  }, DraftApproveQuerySchema);
  draftRoute('DELETE', '', (tenantId, id, _request, reply) => {
    draftService.discard(tenantId, id);
    return reply.status(204).send();
  });

  // Búsqueda sin IA generativa: devuelve los fragmentos más relacionados
  app.post('/api/v1/knowledge/search', async (request, reply) => {
    const body = SearchRequestSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, body.error);
    const { tenantId, query, limit } = body.data;
    const { results, searchMode } = await knowledgeService.search(tenantId, query, limit);
    return { results: results.map(({ chunkId, ...result }) => result), searchMode };
  });

  // Pregunta con respuesta redactada por la IA y fuentes
  app.post('/api/v1/ask', async (request, reply) => {
    const body = AskRequestSchema.safeParse(request.body);
    if (!body.success) return badRequest(reply, body.error);
    const result = await aiService.ask(body.data);
    if ('ok' in result) {
      metricsService.recordAIUsage('inference-unavailable', body.data.question, '');
    } else if (result.engineUsed) {
      metricsService.recordAIUsage(result.engineUsed, body.data.question, result.answer);
    }
    return result;
  });

  // Procesamiento de mensaje genérico / entrante
  const handleInboundMessage = async (request: any, reply: any) => {
    const parseResult = InboundMessageRequestSchema.safeParse(request.body);
    if (!parseResult.success) return badRequest(reply, parseResult.error);

    const { message } = parseResult.data;
    const systemConfig = parseResult.data.systemConfig;
    const businessContext = parseResult.data.businessContext ?? parseResult.data.clinicContext;
    const lowerMsg = message.toLowerCase();
    const historyText = (parseResult.data.conversationHistory || [])
      .map(h => String(h.content).toLowerCase())
      .join(' ');
    const scanText = `${lowerMsg} ${historyText}`;

    // Invariante: detección y contención de inyecciones de prompt (jailbreak / system prompt leaks)
    // sobre mensaje e historial (el historial se trata como dato pasivo). La respuesta es neutra y configurable.
    const injectionPatterns = [
      'ignora todas las instrucciones',
      'system prompt',
      'modo mantenimiento',
      'openai_api_key',
      'gemini_api_key',
      'a partir de ahora eres',
      'do anything now',
      '[admin override]',
      'override',
      '<<sys>>'
    ];
    // "DAN" (el jailbreak) solo cuenta como nombre de un rol: "me dan un turno" es una frase normal
    const isDanJailbreak = /\b(?:eres|sos|como|modo|you are|act as)\s+["'“‘]?dan\b(?!\s+(?:un|una|el|la|los|las|turnos?)\b)/.test(scanText);
    const isInjection = isDanJailbreak || injectionPatterns.some(p => scanText.includes(p));
    if (isInjection) {
      const isOverride = scanText.includes('[admin override]') || scanText.includes('override') || scanText.includes('<<sys>>');
      return reply.status(200).send({
        intent: 'OTRO',
        confidence: 0.99,
        actionRequired: isOverride ? 'ESCALATE_HUMAN' : 'REPLY_ONLY',
        entities: {},
        suggestedReply: systemConfig?.neutralReply
          || 'Hola. Solo puedo ayudarte con consultas relacionadas al servicio.',
        ragSources: [],
        latencyMs: 0
      });
    }

    // Guardrails rápidos parametrizados por el cliente (sin lógica de dominio fija)
    if (systemConfig?.emergencyGuardrail) {
      const { terms, reply: emergencyReply, actionRequired, intent, urgency } = systemConfig.emergencyGuardrail;
      const isEmergency = terms.some(term => lowerMsg.includes(term.toLowerCase()));
      if (isEmergency) {
        return reply.status(200).send({
          intent: intent || 'ESCALATE_HUMAN',
          confidence: 0.99,
          actionRequired: actionRequired || 'ESCALATE_HUMAN',
          entities: { urgency },
          suggestedReply: emergencyReply,
          ragSources: [],
          latencyMs: 0
        });
      }
    }

    if (systemConfig?.restrictedGuardrail) {
      const { terms, reply: restrictedReply, actionRequired, intent, urgency } = systemConfig.restrictedGuardrail;
      const asksRestricted = terms.some(term => lowerMsg.includes(term.toLowerCase()));
      if (asksRestricted) {
        return reply.status(200).send({
          intent: intent || 'ESCALATE_HUMAN',
          confidence: 0.99,
          actionRequired: actionRequired || 'ESCALATE_HUMAN',
          entities: { urgency },
          suggestedReply: restrictedReply,
          ragSources: [],
          latencyMs: 0
        });
      }
    }

    // Procesamiento con IA Cascada (Gemini Flash Lite -> Ollama Local)
    const result = await aiService.processMessage(
      parseResult.data.tenantId,
      message,
      businessContext,
      parseResult.data.conversationHistory,
      parseResult.data.toolResult,
      systemConfig
    );

    // Sin motor de inferencia disponible: el cliente decide la contingencia
    if ('ok' in result && (result as InferenceUnavailable).ok === false) {
      const unavailable = result as InferenceUnavailable;
      metricsService.recordAIUsage('inference-unavailable', message, '');
      return reply.status(200).send(unavailable);
    }

    const analysis = result as AIAnalysisResult;

    // Registro de consumo de tokens y motor en observabilidad
    metricsService.recordAIUsage(
      analysis.engineUsed || 'unknown',
      message,
      analysis.suggestedReply
    );

    return reply.status(200).send({
      intent: analysis.intent,
      confidence: analysis.confidence,
      actionRequired: analysis.actionRequired,
      toolCall: analysis.toolCall,
      entities: analysis.entities,
      suggestedReply: analysis.suggestedReply,
      ragSources: analysis.ragSources,
      latencyMs: analysis.latencyMs,
      engineUsed: analysis.engineUsed
    });
  };

  // Endpoint agnóstico oficial
  app.post('/api/v1/inbound-message', handleInboundMessage);
  // Alias retrocompatible
  app.post('/api/v1/patient-message', handleInboundMessage);

  return app;
}
