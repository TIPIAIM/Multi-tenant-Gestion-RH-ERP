import { getOwnAvatar } from "./auth-avatar.js";
import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { requireTrustedMutationOrigin } from "../../middlewares/mutation-origin.middleware.js";
import {
  changePasswordController, getMeController, loginController,
  logoutController, refreshController, restoreSessionController,
} from "./auth.controller.js";

export const authRouter = Router();
authRouter.use(requireTrustedMutationOrigin);
authRouter.get("/session", restoreSessionController);
// Le login résout son tenant depuis les identifiants, sans cookie ni défaut.
authRouter.post("/login", loginController);
authRouter.post("/refresh", refreshController);
authRouter.get("/me", requireAuth, tenantContextMiddleware, getMeController);
authRouter.post("/change-password", requireAuth, tenantContextMiddleware, changePasswordController);
authRouter.post("/logout", logoutController);

// Photo du compte connecté, sans accès au dossier RH ni dépendance au module Agents.
authRouter.get("/me/avatar", requireAuth, tenantContextMiddleware, getOwnAvatar);
