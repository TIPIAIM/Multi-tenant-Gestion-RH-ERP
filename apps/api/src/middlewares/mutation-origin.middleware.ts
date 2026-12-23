import type { RequestHandler } from "express";
import { isTrustedRequestOrigin } from "../config/web-origin.js";
import { AppError } from "../core/errors/app-error.js";
export const requireTrustedMutationOrigin: RequestHandler = (
  request,
  _response,
  next,
) => {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    next();
    return;
  }
  if (!isTrustedRequestOrigin(request)) {
    next(
      new AppError(
        "Origine de la requête non autorisée.",
        403,
        "ORIGIN_FORBIDDEN",
      ),
    );
    return;
  }
  next();
};
