import assert from "node:assert/strict";
import { test } from "node:test";
import { galleryFileMatches, groupGalleryByDate, matchesDiscussionText } from "../src/pages/piece-transfers/discussion-gallery-utils.ts";
import { COMMUNICATION_EMOJIS, insertCommunicationEmoji, rememberCommunicationEmoji, searchCommunicationEmojis } from "../src/pages/piece-transfers/communication-emoji-data.ts";
import { sameCommunicationFile } from "../src/pages/piece-transfers/communication-document-utils.ts";

const photo = { originalFileName: "Réunion.jpg", mimeType: "image/jpeg", status: "AVAILABLE", canView: true, canDownload: true };
test("gallery searches with accents and filters each attachment by its actual type and name", () => {
  assert.equal(galleryFileMatches(photo, "MEDIA", "reunion"), true);
  assert.equal(galleryFileMatches(photo, "DOCUMENTS", "reunion"), false);
  assert.equal(galleryFileMatches(photo, "MEDIA", "rapport"), false);
  assert.equal(galleryFileMatches(photo, "MEDIA", "amadou", "Amadou Diallo"), true);
  assert.equal(galleryFileMatches(photo, "MEDIA", "édito", "AOD", "Edito de la semaine"), true);
  assert.equal(galleryFileMatches({ ...photo, status: "DELETED" }, "MEDIA"), false);
  assert.equal(galleryFileMatches({ ...photo, canView: false, canDownload: false }, "MEDIA"), false);
  assert.equal(matchesDiscussionText("a.b", "axb"), false);
});

test("images are grouped by date while retaining their order", () => {
  const records = [{ id: 1, createdAt: "2026-12-23T09:00:00Z" }, { id: 2, createdAt: "2026-12-23T10:00:00Z" }, { id: 3, createdAt: "2026-12-20T12:00:00Z" }, { id: 4 }];
  const groups = groupGalleryByDate(records);
  assert.deepEqual(groups.map(group => group.records.map(record => record.id)), [[1, 2], [3], [4]]);
});

test("emoji search recognizes French accents, synonyms and Unicode without duplicate entries", () => {
  assert.equal(new Set(COMMUNICATION_EMOJIS.map(entry => entry.emoji)).size, COMMUNICATION_EMOJIS.length);
  assert.ok(searchCommunicationEmojis("coeur rouge").some(entry => entry.emoji === "❤️"));
  assert.ok(searchCommunicationEmojis("like").some(entry => entry.emoji === "👍"));
  assert.ok(searchCommunicationEmojis("merci").some(entry => entry.emoji === "🙏"));
  assert.ok(searchCommunicationEmojis("guinee").some(entry => entry.emoji === "🇬🇳"));
});

test("recent emojis are deduplicated, limited and known to the picker", () => {
  const recent = rememberCommunicationEmoji(["👍", "😀", "👍", "unknown"], "👍");
  assert.deepEqual(recent, ["👍", "😀"]);
  assert.equal(rememberCommunicationEmoji(COMMUNICATION_EMOJIS.map(entry => entry.emoji), "👍").length, 24);
});

test("emoji insertion replaces selected text and preserves the UTF-16 caret and limit", () => {
  const result = insertCommunicationEmoji("Bonjour Alice", "👍", 8, 13);
  assert.deepEqual(result, { body: "Bonjour 👍", caret: 10 });
  assert.deepEqual(insertCommunicationEmoji("abc", "❤️", 1, 1), { body: "a❤️bc", caret: 3 });
  assert.equal(insertCommunicationEmoji("abc", "👍", 3, 3, 4), null);
});

test("gallery navigation distinguishes files within the same message", () => {
  const item = { transferId: "t", messageId: "m", index: 0, fileName: "photo.jpg", canDownload: true };
  assert.equal(sameCommunicationFile(item, { ...item, fileName: "renamed.jpg" }), true);
  assert.equal(sameCommunicationFile(item, { ...item, index: 1 }), false);
  assert.equal(sameCommunicationFile(item, { ...item, messageId: undefined }), false);
});
