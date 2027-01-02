 import { buildDefaultTenantSettings } from "./settings.defaults.js";
import type { TenantSettingsPayload } from "./settings.types.js";

/** Complète les paramètres sans modifier les choix déjà enregistrés. */
export function normalizeTenantSettings(
  value: TenantSettingsPayload,
  fallback?: TenantSettingsPayload,
): TenantSettingsPayload {
  const defaults = buildDefaultTenantSettings();

  const notifications = Object.assign(
    {},
    defaults.notifications,
    {
      roadmapReminderEnabled: fallback?.notifications.roadmapReminderEnabled ?? defaults.notifications.roadmapReminderEnabled,
      deadlineReminderHours: fallback?.notifications.deadlineReminderHours ?? defaults.notifications.deadlineReminderHours,
      escalationServiceHours: fallback?.notifications.escalationServiceHours ?? defaults.notifications.escalationServiceHours,
      escalationDirectionHours: fallback?.notifications.escalationDirectionHours ?? defaults.notifications.escalationDirectionHours,
      escalationHrHours: fallback?.notifications.escalationHrHours ?? defaults.notifications.escalationHrHours,
      escalationRepeatDays: fallback?.notifications.escalationRepeatDays ?? defaults.notifications.escalationRepeatDays,
    },
    {
      trainingPopupEnabled:
        fallback?.notifications.trainingPopupEnabled ??
        defaults.notifications.trainingPopupEnabled,

      recruitmentPopupEnabled:
        fallback?.notifications.recruitmentPopupEnabled ??
        defaults.notifications.recruitmentPopupEnabled,
    },
    value.notifications,
  );

  return {
    ...value,

    training: {
      ...defaults.training,
      ...fallback?.training,
      ...value.training,
    },

    recruitment: {
      ...defaults.recruitment,
      ...fallback?.recruitment,
      ...value.recruitment,
    },

    notifications,

    featureFlags: {
      ...defaults.featureFlags,
      ...value.featureFlags,
    },
  };
}