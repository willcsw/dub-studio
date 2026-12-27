import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "./supabase";
import { ensureTestGuard, installTestFetchGuard, isTestMode } from "./test-mode";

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
      "https://kbzktczyrzkafmuvyeyh.supabase.co/rest/v1/",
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

test("db() and ensureTestGuard install the guard when process.env is in test mode", async () => {
  const real = globalThis.fetch;
  const saved = { m: process.env.DUB_TEST_MODE, u: process.env.SUPABASE_URL, k: process.env.SUPABASE_SERVICE_ROLE_KEY, v: process.env.VERCEL };
  const stub = (async () => new Response("ok")) as typeof fetch;
  const restore = (k: string, v: string | undefined) => (v === undefined ? delete process.env[k] : (process.env[k] = v));
  try {
    delete process.env.VERCEL;
    process.env.DUB_TEST_MODE = "1";
    process.env.SUPABASE_URL = L;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    globalThis.fetch = stub;
    ensureTestGuard();
    await assert.rejects(fetch("https://api.resend.com/emails"), /blocked in test mode/);

    globalThis.fetch = stub; // fresh unguarded fetch: db() alone must guard it
    try {
      db();
    } catch {
      // createClient can fail on Node 20 (no native WebSocket); the guard is installed before it runs
    }
    await assert.rejects(fetch("https://api.resend.com/emails"), /blocked in test mode/);
  } finally {
    globalThis.fetch = real;
    restore("DUB_TEST_MODE", saved.m);
    restore("SUPABASE_URL", saved.u);
    restore("SUPABASE_SERVICE_ROLE_KEY", saved.k);
    restore("VERCEL", saved.v);
  }
});
