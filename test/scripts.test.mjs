import { test } from "node:test";
import assert from "node:assert/strict";
import { missingRequired, parseEnv, upsertEnvLine, workerVars } from "../scripts/lib/env.mjs";

test("parseEnv handles comments, blanks, = in values, quotes", () => {
  const env = parseEnv(`# comment\n\nA=1\nB = two words \nC="quoted value"\nD='single'\nE=a=b=c\nF=\n#G=nope\n`);
  assert.deepEqual(env, { A: "1", B: "two words", C: "quoted value", D: "single", E: "a=b=c", F: "" });
});

test("missingRequired lists empty or absent keys", () => {
  assert.deepEqual(missingRequired({ A: "1", B: "" }, ["A", "B", "C"]), ["B", "C"]);
});

test("upsertEnvLine replaces existing line and keeps others", () => {
  const out = upsertEnvLine("# x\nA=1\nB=2\n", "A", "9");
  assert.equal(out, "# x\nA=9\nB=2\n");
});

test("upsertEnvLine appends when missing", () => {
  assert.equal(upsertEnvLine("A=1\n", "N8N_WEBHOOK_URL", "https://x/webhook/y"), "A=1\nN8N_WEBHOOK_URL=https://x/webhook/y\n");
  assert.equal(upsertEnvLine("A=1", "B", "2"), "A=1\nB=2\n");
});

test("workerVars keeps only worker keys and drops empty ones", () => {
  const v = workerVars({ YOUTUBE_API_KEY: "k", API_TOKEN: "t", CLOUDFLARE_API_TOKEN: "secret", N8N_API_KEY: "n", AUTH_ENABLED: "false", SESSION_SECRET: "" });
  assert.deepEqual(v, { YOUTUBE_API_KEY: "k", API_TOKEN: "t", AUTH_ENABLED: "false" });
});
