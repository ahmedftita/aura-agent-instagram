import mongoose from 'mongoose';

const brandKnowledgeSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    category: {
      type: String,
      enum: ['brand', 'service', 'tone', 'market', 'faq', 'compliance', 'offer'],
      default: 'brand',
      index: true,
    },
    title: { type: String, required: true, trim: true },
    content: { type: String, required: true, maxlength: 4000 },
    language: { type: String, enum: ['fr', 'en', 'ar', 'tn', 'all'], default: 'all' },
    active: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('BrandKnowledge', brandKnowledgeSchema);
