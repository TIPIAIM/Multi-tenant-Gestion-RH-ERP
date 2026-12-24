import type { RequestHandler } from "express";
import { AppError } from "../../core/errors/app-error.js";
import { AgentModel } from "../agents/agent.model.js";
import { assertCanReadAgent, resolveAgentActor } from "../agents/agent.access.js";
import { agentIdParamsSchema } from "./agent-document.schema.js";

// Reuse the agent profile's direction/service scope for each private document.
export const requireAgentDocumentScope: RequestHandler = async (request, _response, next) => {
  try {
    if (!request.auth || !request.tenant) throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
    const { id } = agentIdParamsSchema.parse(request.params);
    const actor = await resolveAgentActor(request.tenant, request.auth.userId);
    const agent = await AgentModel.findOne({ _id: id, tenantId: request.tenant._id }).exec();
    if (!agent) throw new AppError("Agent introuvable.", 404, "AGENT_NOT_FOUND");
    assertCanReadAgent(agent, actor);
    next();
  } catch (error) { next(error); }
};
