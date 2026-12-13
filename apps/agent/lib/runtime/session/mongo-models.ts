import { model, models, Schema, type InferSchemaType, type Model } from "mongoose";

const rulesetSchema = new Schema(
  {
    permission: { type: String, required: true },
    pattern: { type: String, required: true },
    action: { type: String, required: true, enum: ["allow", "deny", "ask"] },
    expiresAt: { type: String, required: false },
  },
  { _id: false },
);

const queuedPromptSchema = new Schema(
  {
    text: { type: String, required: true },
    agent: { type: String, required: false },
    enqueuedAt: { type: String, required: true },
  },
  { _id: false },
);

const productSessionSchema = new Schema(
  {
    sessionId: { type: String, required: true, unique: true, immutable: true },
    workspaceId: { type: String, required: true, immutable: true },
    userId: { type: String, required: true, immutable: true },
    parentId: { type: String, required: false, immutable: true },
    title: { type: String, required: true },
    agent: { type: String, required: true },
    agentId: { type: String, required: false, immutable: true },
    agentVersionId: { type: String, required: false, immutable: true },
    model: {
      providerId: { type: String, required: true },
      modelId: { type: String, required: true },
    },
    permission: { type: [rulesetSchema], required: true, default: [] },
    queuedPrompts: { type: [queuedPromptSchema], required: true, default: [] },
    time: {
      created: { type: String, required: true, immutable: true },
      updated: { type: String, required: true },
      archived: { type: String, required: false },
    },
    workosDshInitialized: { type: Boolean, default: false },
    // Runner lease (reuses the existing lease-recovery pattern).
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
  },
  { strict: "throw", timestamps: false },
);

productSessionSchema.index({ userId: 1, workspaceId: 1, "time.updated": -1 });

export type ProductSessionRecord = InferSchemaType<typeof productSessionSchema>;
export const ProductSessionModel =
  (models.ZmzaiFrameworkSession as Model<ProductSessionRecord> | undefined) ??
  model<ProductSessionRecord>("ZmzaiFrameworkSession", productSessionSchema);

const productMessageSchema = new Schema(
  {
    messageId: { type: String, required: true, unique: true, immutable: true },
    sessionId: { type: String, required: true, immutable: true },
    // Full wire MessageInfo minus duplication: role discriminates the shape.
    info: { type: Schema.Types.Mixed, required: true },
  },
  { strict: "throw", timestamps: false },
);

productMessageSchema.index({ sessionId: 1 });

export type ProductMessageRecord = InferSchemaType<typeof productMessageSchema>;
export const ProductMessageModel =
  (models.ZmzaiFrameworkMessage as Model<ProductMessageRecord> | undefined) ??
  model<ProductMessageRecord>("ZmzaiFrameworkMessage", productMessageSchema);

const productPartSchema = new Schema(
  {
    partId: { type: String, required: true, unique: true, immutable: true },
    sessionId: { type: String, required: true, immutable: true },
    messageId: { type: String, required: true, immutable: true },
    part: { type: Schema.Types.Mixed, required: true },
  },
  { strict: "throw", timestamps: false },
);

productPartSchema.index({ sessionId: 1, messageId: 1 });

export type ProductPartRecord = InferSchemaType<typeof productPartSchema>;
export const ProductPartModel =
  (models.ZmzaiFrameworkPart as Model<ProductPartRecord> | undefined) ?? model<ProductPartRecord>("ZmzaiFrameworkPart", productPartSchema);
