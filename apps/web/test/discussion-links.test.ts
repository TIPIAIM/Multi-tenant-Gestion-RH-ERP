import { test } from "node:test";
import assert from "node:assert/strict";
import { extractDiscussionLinks } from "../src/pages/piece-transfers/discussion-link-utils.ts";

test("links are extracted without trailing punctuation or executable schemes", () => {
  const input = "Voir https://example.org/document.pdf, http://example.com/notes. javascript:alert(1)";
  const results = extractDiscussionLinks(input);
  assert.deepEqual(results.map(link => link.href), ["https://example.org/document.pdf", "http://example.com/notes"]);
  for (const link of results) assert.equal(input.slice(link.start, link.end), link.text);
});

test("malformed links and URLs containing credentials remain plain text", () => {
  assert.deepEqual(extractDiscussionLinks("https:// https://user:password@example.org/ data:text/html,x"), []);
});
