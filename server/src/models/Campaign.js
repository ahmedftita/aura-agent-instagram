import mongoose from 'mongoose';

const campaignSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    objective: { type: String, maxlength: 600, default: '' },
    status: {
      type: String,
      enum: ['draft', 'pending_approval', 'active', 'paused', 'completed'],
      default: 'draft',
      index: true,
    },
    targetCategory: { type: String, default: 'wedding_planner' },
    targetCities: { type: [String], default: ['Tunis'] },
    serviceFocus: { type: String, default: 'digital_invitation' },
    language: { type: String, enum: ['fr', 'en', 'ar', 'tn'], default: 'fr' },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    budget: { type: Number, min: 0, default: 0 },
    currency: { type: String, default: 'TND' },
    prospects: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Prospect' }],
    messageTemplate: { type: String, default: '', maxlength: 2000 },
    metrics: {
      prospectsTargeted: { type: Number, default: 0 },
      messagesPrepared: { type: Number, default: 0 },
      messagesSent: { type: Number, default: 0 },
      repliesReceived: { type: Number, default: 0 },
      conversions: { type: Number, default: 0 },
    },
    isDemo: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('Campaign', campaignSchema);
