import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnread, toCommentDTO } from "./comments";

const row = { id: "c1", thread_id: "t1", body: "Hi", mentions: [], created_at: "2026-12-29T00:00:00Z", edited_at: null };

test("toCommentDTO names AI comments PodBridge AI", () => {
  const dto = toCommentDTO({ ...row, author_id: null, is_ai: true, ai_model: "deepseek-flash" }, new Map());
  assert.equal(dto.authorId, "ai");
  assert.equal(dto.authorName, "PodBridge AI");
  assert.equal(dto.isAi, true);
  assert.equal(dto.aiModel, "deepseek-flash");
});

test("toCommentDTO keeps Former member for deleted people", () => {
  const dto = toCommentDTO({ ...row, author_id: "gone", is_ai: false, ai_model: null }, new Map([["m1", "Will"]]));
  assert.equal(dto.authorName, "Former member");
  assert.equal(dto.isAi, false);
  assert.equal(dto.aiModel, null);
});

test("AI comments are unread only for the thread creator", () => {
  const ai = { ...row, author_id: null, is_ai: true, ai_model: "x" };
  assert.equal(isUnread([ai], "creator", "creator", undefined), true);
  assert.equal(isUnread([ai], "other", "creator", undefined), false);
  const human = { ...row, author_id: "creator", is_ai: false, ai_model: null };
  assert.equal(isUnread([human], "other", "creator", undefined), true);
  assert.equal(isUnread([human], "creator", "creator", undefined), false);
  assert.equal(isUnread([ai], "creator", "creator", "2026-12-30T00:00:00Z"), false);
});
