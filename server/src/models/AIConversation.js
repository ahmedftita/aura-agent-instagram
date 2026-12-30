import mongoose from 'mongoose';

const aiMessageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
    content: { type: String, required: true, maxlength: 12000 },
    intent: { type: String, default: '' },
    structuredData: { type: mongoose.Schema.Types.Mixed, default: null },
    suggestedActions: { type: [mongoose.Schema.Types.Mixed], default: [] },
    provider: { type: String, default: '' },
    model: { type: String, default: '' },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const aiConversationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, default: 'Nouvelle session AuraDigital AI', maxlength: 180 },
    messages: [aiMessageSchema],
    totalTokensUsed: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.model('AIConversation', aiConversationSchema);
