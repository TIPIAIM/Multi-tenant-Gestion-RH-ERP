import mongoose, { Schema, model, type Model } from "mongoose";
import { userRoles, type User } from "./user.types.js";

const userSchema = new Schema<User>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },

    /**
     * Liaison souple : plusieurs comptes peuvent pointer vers le même Agent.
     * Ne pas mettre unique: true.
     */
    agentId: {
      type: Schema.Types.ObjectId,
      ref: "Agent",
      default: null,
      index: true,
    },

    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 160,
    },

    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 180,
      index: true,
    },

    passwordHash: {
      type: String,
      required: true,
      select: false,
    },

    authVersion: { type: Number, default: 0, min: 0 },
    authMfa: { type: new Schema({ secret: { type: String, required: true }, recoveryHashes: { type: [String], required: true }, lastCounter: { type: Number, required: true }, enabledAt: { type: Date, required: true } }, { _id: false }), select: false, default: undefined },
    saasAccessBlocked: { type: Boolean, default: false },
    saasAccessRevision: { type: Number, default: 0, min: 0 },

    role: {
      type: String,
      required: true,
      enum: userRoles,
      index: true,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

    mustChangePassword: {
      type: Boolean,
      default: true,
    },

    emailVerifiedAt: {
      type: Date,
      default: null,
    },

    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

userSchema.index(
  {
    tenantId: 1,
    email: 1,
  },
  {
    unique: true,
  },
);

userSchema.index({ tenantId: 1, role: 1, isActive: 1 });
userSchema.index({ tenantId: 1, agentId: 1 });
userSchema.index({ tenantId: 1, createdAt: -1 });
userSchema.index({ tenantId: 1, saasAccessBlocked: 1, _id: 1 });

export const UserModel =
  (mongoose.models.User as Model<User> | undefined) || model<User>("User", userSchema);
