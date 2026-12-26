import assert from "node:assert/strict";
import { test } from "node:test";
import { nextDelay } from "./chain";

test("keeps going right away after a chunk of work", () => {
  assert.equal(nextDelay({ state: "progress", step: "synthesize", done: false }), 0);
  assert.equal(nextDelay({ state: "progress", step: "assemble", done: true }), 0);
});

test("waits out a step's backoff, rounded up to whole seconds", () => {
  assert.equal(nextDelay({ state: "waiting", step: "translate", waitMs: 12_300 }), 13);
});

test("never sends with a zero or negative wait while backing off", () => {
  assert.equal(nextDelay({ state: "waiting", step: "translate", waitMs: 0 }), 1);
  assert.equal(nextDelay({ state: "waiting", step: "translate", waitMs: -500 }), 1);
});

test("comes back shortly after a failure that will be retried", () => {
  assert.equal(nextDelay({ state: "failed", step: "synthesize", error: "429", willRetry: true }), 5);
});

test("stops when a failure needs a person", () => {
  assert.equal(nextDelay({ state: "failed", step: "synthesize", error: "quota", willRetry: false }), null);
});

test("stops when the job is done or paused", () => {
  assert.equal(nextDelay({ state: "idle", status: "done" }), null);
  assert.equal(nextDelay({ state: "idle", status: "paused" }), null);
});

test("checks back in 30 seconds when another run holds the job", () => {
  assert.equal(nextDelay({ state: "busy", waitMs: 5000 }), 30);
});
