import type { HydratedDocument } from "mongoose";
import type { SaasLicense } from "../saas/saas-policy.js";
import type { ModuleAccessOverrides } from "../saas/saas-module-access.policy.js";

export const tenantStatuses = [
  "ACTIVE",
  "SUSPENDED",
  "ARCHIVED",
] as const;

export type TenantStatus = (typeof tenantStatuses)[number];

export type TenantBranding = {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  logoUrl?: string;
};

export interface Tenant {
  name: string;
  legalName: string;
  slug: string;
  status: TenantStatus;
  contactEmail?: string;
  contactPhone?: string;
  address?: string;
  taxIdentifier?: string;
  registrationNumber?: string;
  branding: TenantBranding;
  saasInternal?: boolean;
  /** Independent of license, company status, and RH module entitlements. */
  saasAccessBlocked?: boolean;
  saasAccessRevision?: number;
  saasLicense?: SaasLicense;
  saasRevision?: number;
  /** Logically deleted, unpaid self-registration (never a customer data purge). */
  saasRegistrationDeletedAt?: Date;
  saasModuleAccess?: ModuleAccessOverrides;
  saasModuleRevision?: number;
}

export type TenantDocument = HydratedDocument<Tenant>;

export type PublicTenant = {
  id: string;
  name: string;
  legalName: string;
  slug: string;
  status: TenantStatus;
  branding: TenantBranding;
};
