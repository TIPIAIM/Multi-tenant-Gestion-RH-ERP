import mongoose, {
    Schema,
    type Model,
  } from "mongoose";
  import {
    tenantStatuses,
    type Tenant,
    type TenantBranding,
  } from "./tenant.types.js";
  
  const brandingSchema = new Schema<TenantBranding>(
    {
      primaryColor: {
        type: String,
        required: true,
        match: /^#[0-9A-Fa-f]{6}$/,
      },
      secondaryColor: {
        type: String,
        required: true,
        match: /^#[0-9A-Fa-f]{6}$/,
      },
      accentColor: {
        type: String,
        required: true,
        match: /^#[0-9A-Fa-f]{6}$/,
      },
      logoUrl: {
        type: String,
        trim: true,
      },
    },
    {
      _id: false,
    },
  );
  
  const tenantSchema = new Schema<Tenant>(
    {
      name: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 120,
      },
      legalName: {
        type: String,
        required: true,
        trim: true,
        minlength: 2,
        maxlength: 180,
      },
      slug: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true,
        match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      },
      status: {
        type: String,
        enum: [...tenantStatuses],
        default: "ACTIVE",
        required: true,
      },
      contactEmail: {
        type: String,
        trim: true,
        lowercase: true,
      },
      contactPhone: {
        type: String,
        trim: true,
      },
      address: {
        type: String,
        trim: true,
        maxlength: 300,
      },
      taxIdentifier: { type: String, trim: true, maxlength: 80 },
      registrationNumber: { type: String, trim: true, maxlength: 80 },
      branding: {
        type: brandingSchema,
        required: true,
      },
      // Only the server-side owner bootstrap assigns this marker.
      saasInternal: { type: Boolean, default: false, immutable: true },
      saasAccessBlocked: { type: Boolean, default: false },
      saasAccessRevision: { type: Number, default: 0, min: 0 },
      saasLicense: {
        type: new Schema({
          kind: { type: String, enum: ["TRIAL", "PAID", "VIP"], required: true },
          planId: String,
          planName: { type: String, required: true },
          maxUsers: { type: Number, required: true, min: 1 },
          startsAt: { type: Date, required: true },
          endsAt: { type: Date, required: function (this: { kind: string }) { return this.kind !== "VIP"; } },
          graceDays: { type: Number, required: true, min: 0 },
          suspended: { type: Boolean, default: false },
          trialConsumed: { type: Boolean, default: undefined },
        }, { _id: false }),
        default: undefined,
      },
      saasRevision: { type: Number, default: 0 },
      saasRegistrationDeletedAt: { type: Date, default: undefined },
      // Owner-only entitlements. Absence preserves existing business modules but denies manual backups.
      saasModuleAccess: {
        type: new Schema({
          dashboard: Boolean, organisation: Boolean, agents: Boolean, users: Boolean, files: Boolean,
          "piece-transfers": Boolean, tasks: Boolean, roadmaps: Boolean, payroll: Boolean, attendance: Boolean,
          leaves: Boolean, reports: Boolean, evaluations: Boolean, attestations: Boolean, certificats: Boolean,
          trainings: Boolean, recruitment: Boolean, settings: Boolean, audit: Boolean, backups: Boolean, abonnement: Boolean,
        }, { _id: false }),
        default: undefined,
      },
      saasModuleRevision: { type: Number, default: 0, min: 0 },
    },
    {
      timestamps: true,
      versionKey: false,
    },
  );
  
   
  tenantSchema.index({ "saasLicense.endsAt": 1, "saasLicense.suspended": 1 });
  tenantSchema.index({ status: 1, "saasLicense.kind": 1, "saasLicense.endsAt": 1 });
  tenantSchema.index({ createdAt: 1 });
  export const TenantModel: Model<Tenant> =
    (mongoose.models.Tenant as Model<Tenant> | undefined) ??
    mongoose.model<Tenant>("Tenant", tenantSchema);
