import assert from "node:assert/strict";
import { test } from "node:test";
import { PipelineError } from "./errors";
import { resolveLink } from "./podcast";

test("resolveLink asks for a single video when given a YouTube playlist or channel", async () => {
  for (const url of ["https://www.youtube.com/playlist?list=PL123", "https://www.youtube.com/@somechannel"]) {
    await assert.rejects(resolveLink(url), (e: Error) => e instanceof PipelineError && /single video/i.test(e.message), url);
  }
});

test("resolveLink still turns away sites that need their own downloader", async () => {
  await assert.rejects(resolveLink("https://www.xiaoyuzhoufm.com/episode/abc"), (e: Error) =>
    e instanceof PipelineError && /special downloader/.test(e.message),
  );
});
