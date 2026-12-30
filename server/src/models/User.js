import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: ['owner', 'admin', 'editor', 'viewer'],
      default: 'editor',
      index: true,
    },
    avatarUrl: { type: String, default: '' },
    preferredLanguage: {
      type: String,
      enum: ['fr', 'en', 'ar', 'tn'],
      default: 'fr',
    },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    notificationsPrefs: {
      emailFollowUps: { type: Boolean, default: true },
      inAppApprovals: { type: Boolean, default: true },
      inAppMessages: { type: Boolean, default: true },
      weeklyDigest: { type: Boolean, default: true },
    },
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = async function comparePassword(plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

userSchema.statics.hashPassword = async function hashPassword(plain) {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(plain, salt);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    name: this.name,
    email: this.email,
    role: this.role,
    avatarUrl: this.avatarUrl,
    preferredLanguage: this.preferredLanguage,
    isActive: this.isActive,
    lastLoginAt: this.lastLoginAt,
    notificationsPrefs: this.notificationsPrefs,
    createdAt: this.createdAt,
  };
};

export default mongoose.model('User', userSchema);
