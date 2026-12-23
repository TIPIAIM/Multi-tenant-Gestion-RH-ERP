import assert from "node:assert/strict";
import { test } from "node:test";
import { discussionFileSearchCondition } from "../src/modules/piece-transfers/piece-transfer-search.ts";

test("typed search binds the filename and MIME constraints to the same available attachment", () => {
  const condition = discussionFileSearchCondition("MEDIA", "reunion") as { $or: Array<Record<string, any>> };
  const match = condition.$or[1]!.attachments.$elemMatch;
  assert.equal(match.mimeType.test("image/jpeg"), true);
  assert.equal(match.mimeType.test("application/pdf"), false);
  assert.equal(match.originalFileName.test("Réunion.jpg"), true);
  assert.equal(match.originalFileName.test("rapport.pdf"), false);
  assert.deepEqual(match.status, { $ne: "DELETED" });
  const common = condition.$or[0]!.$and;
  assert.equal(common[1].$or[0].body.test("Réunion"), true);
  assert.equal(common[1].$or[1].senderNameSnapshot.test("Réunion"), true);
});

test("document and audio type filters are distinct", () => {
  const documents = discussionFileSearchCondition("DOCUMENTS") as { $or: Array<Record<string, any>> };
  const audio = discussionFileSearchCondition("AUDIO") as { $or: Array<Record<string, any>> };
  assert.equal(documents.$or[0]!.attachments.$elemMatch.mimeType.test("application/pdf"), true);
  assert.equal(documents.$or[0]!.attachments.$elemMatch.mimeType.test("image/png"), false);
  assert.equal(documents.$or[0]!.attachments.$elemMatch.mimeType.test("audio/ogg"), false);
  assert.equal(audio.$or[0]!.attachments.$elemMatch.mimeType.test("audio/ogg"), true);
});
