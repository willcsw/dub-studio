import assert from "node:assert/strict";
import { test } from "node:test";
import { emailFor, escapeHtml, recipients, renderBody } from "./notify";

const active = new Set(["will", "lena", "ivan", "olga"]);

test("recipients: mentioned people and earlier participants, never the actor", () => {
  assert.deepEqual(
    recipients({ kind: "reply", actorId: "lena", mentions: ["ivan", "lena"], participants: ["will", "lena"], ownerId: "olga", active }).sort(),
    ["ivan", "will"],
  );
});

test("recipients: the job owner hears about new threads only", () => {
  const base = { actorId: "lena", mentions: [], participants: ["lena"], ownerId: "olga", active };
  assert.deepEqual(recipients({ ...base, kind: "thread" }), ["olga"]);
  assert.deepEqual(recipients({ ...base, kind: "reply" }), []);
});

test("recipients: removed members get nothing, duplicates collapse", () => {
  assert.deepEqual(
    recipients({ kind: "thread", actorId: "will", mentions: ["gone", "ivan", "ivan"], participants: ["ivan"], ownerId: "will", active }),
    ["ivan"],
  );
});

test("escapes HTML", () => {
  assert.equal(escapeHtml(`<b>"x"&'y'`), "&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;");
});

test("mention tokens render as plain @names, escaped", () => {
  assert.equal(renderBody("hi @[Lena](member:1) <script>"), "hi @Lena &lt;script&gt;");
});

test("email subject can't carry header line breaks", () => {
  const e = emailFor(
    { id: "e1", kind: "reply", jobId: "j", threadId: "t", actorId: "lena", mentions: [] },
    { actorName: "Lena\r\nBcc: evil@x.y", jobTitle: "Job\nTitle", quote: "встали", body: "agree", recipientMentioned: false },
  );
  assert.equal(/[\r\n]/.test(e.subject), false);
  assert.match(e.html, /href="https:\/\/dub-studio-zeta\.vercel\.app\/studio\/jobs\/j\?comment=t"/);
});

test("mentions show the member's real name, not the name written in the token", () => {
  assert.equal(renderBody("hi @[Alice](member:bob)", new Map([["bob", "Bob"]])), "hi @Bob");
});

test("emails show mentioned members by their real names", () => {
  const e = emailFor(
    { id: "e1", kind: "thread", jobId: "j", threadId: "t", actorId: "lena", mentions: ["bob"] },
    { actorName: "Lena", jobTitle: "Job", quote: "q", body: "hey @[Alice](member:bob)", recipientMentioned: true, names: new Map([["bob", "Bob"]]) },
  );
  assert.match(e.html, /hey @Bob/);
  assert.match(e.text, /hey @Bob/);
});
