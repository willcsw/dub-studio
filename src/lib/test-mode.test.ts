import assert from "node:assert/strict";
import { test } from "node:test";
import { installTestFetchGuard, isTestMode } from "./test-mode";

const L = "http://127.0.0.1:54321";

test("isTestMode needs the flag, no VERCEL and a local Supabase", () => {
  assert.equal(isTestMode({ DUB_TEST_MODE: "1", SUPABASE_URL: L }), true);
  assert.equal(isTestMode({ DUB_TEST_MODE: "1", SUPABASE_URL: L, VERCEL: "1" }), false);
  assert.equal(isTestMode({ DUB_TEST_MODE: "1", SUPABASE_URL: "https://kbzktczyrzkafmuvyeyh.supabase.co" }), false);
  assert.equal(isTestMode({}), false);
});

test("fetch guard blocks provider hosts and passes local ones through", async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: unknown) => {
    seen.push(String(input));
    return new Response("ok");
  }) as typeof fetch;
  try {
    installTestFetchGuard();
    for (const url of [
      "https://api.elevenlabs.io/v1/x",
      "https://api.anthropic.com/v1/messages",
      "https://api.apify.com/v2/x",
      "https://api.resend.com/emails",
      "https://www.youtube.com/oembed",
      "https://x.vercel-queue.com/api",
    ]) {
      await assert.rejects(fetch(url), /blocked in test mode/);
    }
    const res = await fetch("http://127.0.0.1:54321/rest/v1/");
    assert.equal(await res.text(), "ok");
    assert.deepEqual(seen, ["http://127.0.0.1:54321/rest/v1/"]);
  } finally {
    globalThis.fetch = real;
  }
});
