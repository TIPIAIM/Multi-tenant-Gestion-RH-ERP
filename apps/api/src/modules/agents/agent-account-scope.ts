import type { Types } from "mongoose";

// E-mail is contact data, not an authorization relationship. A configured
// explicit link takes priority; an invalid link fails closed without fallback.
export function activeAgentAccountFilter(tenantId: Types.ObjectId, user: {
  _id: Types.ObjectId | string;
  agentId?: Types.ObjectId | string | null;
}) {
  return {
    tenantId, employmentStatus: "ACTIVE" as const,
    ...(user.agentId ? { _id: user.agentId } : { userId: user._id }),
  };
}
