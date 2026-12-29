import { z } from 'zod';

const IdSchema = z.string().regex(/^[a-z0-9_-]+$/).min(2).max(64);
const textSchema = (min: number, max: number) =>
  z.string().min(min).max(max).refine(val => !val.includes('\0'), 'Caracteres nulos prohibidos');

export const ToolDefinitionSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().min(1).max(500),
  params: z.array(z.string().min(1).max(50)).max(20).optional()
}).strict();

export const GuardrailRuleSchema = z.object({
  terms: z.array(z.string().min(1).max(100)).max(50),
  reply: z.string().min(1).max(1000),
  // `EXECUTE_ACTION` es la acción genérica. `CREATE_PENDING_BOOKING` se acepta
  // por compatibilidad con configuraciones existentes (deprecado).
  actionRequired: z.enum(['REPLY_ONLY', 'EXECUTE_ACTION', 'CREATE_PENDING_BOOKING', 'ESCALATE_HUMAN', 'CALL_TOOL']),
  intent: z.string().min(1).max(50).default('OTRO'),
  urgency: z.enum(['baja', 'media', 'alta']).default('baja')
}).strict();

/**
 * Configuración genérica provista por el cliente. El motor de inferencia no asume
 * ningún dominio: todo el comportamiento (prompt, reglas, tools, intenciones y
 * mensajes de guardrail) se compone a partir de estos campos.
 */
export const SystemConfigSchema = z.object({
  systemPrompt: z.string().min(10).max(8000).optional(),
  systemRole: z.string().min(10).max(2000).optional(),
  operationalRules: z.array(z.string().min(1).max(500)).max(50).optional(),
  availableTools: z.array(ToolDefinitionSchema).max(20).optional(),
  neutralReply: z.string().min(1).max(1000).optional(),
  emergencyGuardrail: GuardrailRuleSchema.optional(),
  restrictedGuardrail: GuardrailRuleSchema.optional(),
  allowedIntents: z.array(z.string().min(1).max(50)).max(20).optional()
}).strict();

const OpenContextSchema = z.record(z.string(), z.any());

export const InboundMessageRequestSchema = z.object({
  tenantId: z.string().regex(/^[a-z0-9_-]+$/).min(2).max(64),
  /** Identificador de usuario o entidad (opcional o reemplazando a patientId) */
  userId: z.union([z.string(), z.number()]).optional(),
  patientId: z.number().int().positive().max(2147483647).optional(),
  phone: z.string().regex(/^\+?[1-9]\d{7,14}$/, 'Formato telefónico E.164 inválido').optional(),
  message: z.string().min(1).max(1000).refine(val => !val.includes('\0'), 'Caracteres nulos prohibidos'),
  systemConfig: SystemConfigSchema.optional(),
  businessContext: OpenContextSchema.optional(),
  /** @deprecated usar businessContext. Se mantiene por compatibilidad. */
  clinicContext: OpenContextSchema.optional(),
  toolResult: z.object({
    tool: z.string().min(1).max(100),
    data: z.any()
  }).optional(),
  conversationHistory: z.array(z.object({
    role: z.enum(['user', 'assistant', 'paciente', 'asistente']),
    content: z.string().min(1).max(2000)
  }).strict()).max(10).optional()
}).strict();

/** @deprecated usar InboundMessageRequestSchema */
export const PatientMessageRequestSchema = InboundMessageRequestSchema;

export const KnowledgeDocumentRequestSchema = z.object({
  tenantId: IdSchema,
  documentId: IdSchema,
  title: textSchema(3, 200),
  content: textSchema(10, 50000)
}).strict();

export const TenantQuerySchema = z.object({ tenantId: IdSchema }).strict();
export const DocumentParamsSchema = z.object({ documentId: IdSchema }).strict();

/** Un texto revisado por una persona puede ser más largo que uno cargado directo por API. */
export const MAX_REVIEWED_CONTENT = 500000;

export const DraftParamsSchema = z.object({ draftId: z.uuid() }).strict();
export const DraftUploadQuerySchema = z.object({ tenantId: IdSchema, filename: textSchema(1, 255) }).strict();
export const DraftUpdateSchema = z.object({
  title: z.string().trim().min(3).max(200).refine(val => !val.includes('\0'), 'Caracteres nulos prohibidos'),
  content: textSchema(10, MAX_REVIEWED_CONTENT)
}).strict();
export const DraftApproveQuerySchema = z.object({
  tenantId: IdSchema,
  replace: z.enum(['true', 'false']).default('false')
}).strict();

const ResultLimitSchema = z.number().int().min(1).max(20).default(5);

export const SearchRequestSchema = z.object({
  tenantId: IdSchema,
  query: textSchema(1, 2000),
  limit: ResultLimitSchema
}).strict();

export const AskRequestSchema = z.object({
  tenantId: IdSchema,
  question: textSchema(1, 2000),
  /** Rol y tono del asistente. Las reglas de citar y no inventar se agregan siempre. */
  instructions: textSchema(10, 4000).optional(),
  noAnswerReply: textSchema(1, 1000).optional(),
  limit: ResultLimitSchema,
  conversationHistory: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: textSchema(1, 2000)
  }).strict()).max(10).optional()
}).strict();

export const AppParamsSchema = z.object({ app: z.string().regex(/^[a-z0-9-]{2,64}$/) }).strict();
/** null: sin tope. 0: la clave no puede consultar. */
export const AppLimitsSchema = z.object({
  name: z.string().trim().min(1).max(60).refine(val => !val.includes('\0'), 'Caracteres nulos prohibidos').nullable(),
  dailyQueries: z.number().int().min(0).max(1000000).nullable(),
  monthlyUsd: z.number().min(0).max(100000).nullable()
}).strict();

export const QueryLogQuerySchema = z.object({
  outcome: z.enum(['found', 'not_found', 'unavailable']).optional(),
  app: AppParamsSchema.shape.app.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
}).strict();

export type PatientMessageRequest = z.infer<typeof PatientMessageRequestSchema>;
export type KnowledgeDocumentRequest = z.infer<typeof KnowledgeDocumentRequestSchema>;
export type SystemConfig = z.infer<typeof SystemConfigSchema>;
export type GuardrailRule = z.infer<typeof GuardrailRuleSchema>;
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;
export type AskRequest = z.infer<typeof AskRequestSchema>;
