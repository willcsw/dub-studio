import assert from "node:assert/strict";
import { test } from "node:test";
import { appConfig, stepInfo } from "./app-config";

test("appConfig lists languages and limits", () => {
  const c = appConfig();
  assert.deepEqual(c.languages, [
    { code: "zh", label: "Chinese (Mandarin)" },
    { code: "ru", label: "Russian" },
  ]);
  assert.equal(typeof c.maxUploadMb, "number");
  assert.equal(typeof c.maxDurationMin, "number");
  assert.equal(c.minAppVersion, process.env.IOS_MIN_APP_VERSION ?? "1.0.0");
});

test("stepInfo points at the failed step", () => {
  const steps = [
    { step: "transcribe", status: "done", position: 1 },
    { step: "translate", status: "failed", position: 2 },
  ] as const;
  assert.deepEqual(stepInfo([...steps]), { current_step: "translate", failed_step: "translate" });
});

test("stepInfo is null when everything is done", () => {
  const steps = [
    { step: "transcribe", status: "done", position: 1 },
    { step: "translate", status: "done", position: 2 },
  ] as const;
  assert.deepEqual(stepInfo([...steps]), { current_step: null, failed_step: null });
});

test("stepInfo orders by position", () => {
  const steps = [
    { step: "translate", status: "pending", position: 2 },
    { step: "transcribe", status: "running", position: 1 },
  ] as const;
  assert.deepEqual(stepInfo([...steps]), { current_step: "transcribe", failed_step: null });
});
