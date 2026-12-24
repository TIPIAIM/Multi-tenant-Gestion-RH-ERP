import { z } from "zod";
import { existingPasswordSchema, newPasswordSchema } from "./password-policy.js";

const emailSchema = z
  .string()
  .trim()
  .email("L'adresse email est invalide.")
  .max(180);

export const loginSchema = z.object({
  email: emailSchema,
  password: existingPasswordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: existingPasswordSchema,
  newPassword: newPasswordSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<
  typeof changePasswordSchema
>;
