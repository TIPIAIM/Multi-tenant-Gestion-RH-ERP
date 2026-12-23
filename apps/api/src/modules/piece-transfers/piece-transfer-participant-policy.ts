type Discussion = { status: string; senderUserId: { toString(): string } | string };
type Actor = { userId: string; role: string };

/** A read-only supervisor cannot silently expand the audience of a private conversation. */
export function canManageParticipants(transfer: Discussion, actor: Actor, isRecipient: boolean): boolean {
  return transfer.status === "ACTIVE" &&
    (transfer.senderUserId.toString() === actor.userId || (actor.role === "TENANT_ADMIN" && isRecipient));
}
