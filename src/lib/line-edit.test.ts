import assert from "node:assert/strict";
import { test } from "node:test";
import { saveLineText, type LineEditDeps } from "./line-edit";

function fake(opts: { current?: { draft_text: string | null; final_text: string | null } | null; writes?: boolean; remapThrows?: boolean } = {}) {
  const calls: string[] = [];
  const deps: LineEditDeps = {
    read: async () => (opts.current === undefined ? { draft_text: "draft", final_text: "old text" } : opts.current),
    writeIfUnchanged: async (_id, before, text) => {
      calls.push(`write:${before.final_text}->${text}`);
      return opts.writes ?? true;
    },
    revoice: async () => void calls.push("revoice"),
    remap: async (_id, oldText, newText) => {
      calls.push(`remap:${oldText}->${newText}`);
      if (opts.remapThrows) throw new Error("db down");
    },
  };
  return { deps, calls };
}

test("saves the trimmed text, re-voices, and moves highlights from the old text", async () => {
  const f = fake();
  assert.equal(await saveLineText("job", "seg", "  new text ", f.deps), "saved");
  assert.deepEqual(f.calls, ["write:old text->new text", "revoice", "remap:old text->new text"]);
});

test("falls back to the draft as the old text when the line wasn't reviewed", async () => {
  const f = fake({ current: { draft_text: "draft", final_text: null } });
  await saveLineText("job", "seg", "x", f.deps);
  assert.ok(f.calls.includes("remap:draft->x"));
});

test("if the line changed since it was read, nothing is moved and the person is asked to retry", async () => {
  const f = fake({ writes: false });
  assert.equal(await saveLineText("job", "seg", "new", f.deps), "conflict");
  assert.deepEqual(f.calls, ["write:old text->new"]);
});

test("a missing line is reported, not saved", async () => {
  const f = fake({ current: null });
  assert.equal(await saveLineText("job", "seg", "new", f.deps), "not_found");
  assert.deepEqual(f.calls, []);
});

test("a failure moving highlights still leaves the line saved and re-voiced", async () => {
  const f = fake({ remapThrows: true });
  assert.equal(await saveLineText("job", "seg", "new", f.deps), "saved");
  assert.deepEqual(f.calls, ["write:old text->new", "revoice", "remap:old text->new"]);
});
