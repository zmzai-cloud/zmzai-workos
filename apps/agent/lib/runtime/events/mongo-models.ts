import { model, models, Schema, type InferSchemaType, type Model } from "mongoose";

const productEventSchema = new Schema(
  {
    eventId: { type: String, required: true, unique: true, immutable: true },
    sessionId: { type: String, required: true, immutable: true },
    seq: { type: Number, required: true, immutable: true },
    type: { type: String, required: true, maxlength: 96, immutable: true },
    data: { type: Schema.Types.Mixed, required: true, immutable: true },
    at: { type: Date, required: true, immutable: true },
  },
  { strict: "throw", timestamps: false },
);

productEventSchema.index({ sessionId: 1, seq: 1 }, { unique: true });

export type ProductEventRecord = InferSchemaType<typeof productEventSchema>;
export const ProductEventModel =
  (models.ZmzaiFrameworkEvent as Model<ProductEventRecord> | undefined) ?? model<ProductEventRecord>("ZmzaiFrameworkEvent", productEventSchema);

/** Per-session atomic sequence counter for event ordering. */
const productSeqSchema = new Schema(
  {
    sessionId: { type: String, required: true, unique: true, immutable: true },
    seq: { type: Number, required: true },
  },
  { strict: "throw", timestamps: false },
);

export type ProductSeqRecord = InferSchemaType<typeof productSeqSchema>;
export const ProductSeqModel =
  (models.ZmzaiFrameworkSeq as Model<ProductSeqRecord> | undefined) ?? model<ProductSeqRecord>("ZmzaiFrameworkSeq", productSeqSchema);
