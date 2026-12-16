import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createHostSpeech, createHostVoiceCatalog, hostOffersSpeech } from "../webui/host-voices.js";

function fixture() {
  let listener;
  let resolve;
  const calls = [];
  const changes = [];
  const bridge = {
    version: 1,
    async context() { return { ok: true, value: { version: 1, permissions: [{ permission: "account.voices" }] } }; },
    subscribe(fn) { listener = fn; return () => { listener = undefined; }; },
    invoke(...args) { calls.push(args); return new Promise(r => { resolve = r; }); },
    async cancel(id) { calls.push(["cancel", id]); },
  };
  const catalog = createHostVoiceCatalog(bridge, (...args) => changes.push(args), () => "request-id");
  return { bridge, calls, changes, catalog, resolve: value => resolve(value), invalidate: () => listener({ status: "invalidated" }) };
}

test("no bridge preserves the independent WebUI path", () => {
  assert.equal(createHostVoiceCatalog(undefined, assert.fail), null);
});

test("a v1 voice-only bridge does not offer TTS or request permission", async () => {
  const { bridge, calls } = fixture();
  assert.equal(await hostOffersSpeech(undefined), false);
  assert.equal(await hostOffersSpeech({ version: 1 }), false);
  assert.equal(await hostOffersSpeech(bridge), false);
  bridge.context = async () => { throw new Error("closed"); };
  assert.equal(await hostOffersSpeech(bridge), false);
  bridge.context = async () => ({ ok: true, value: { version: 1, permissions: [{ permission: "model.tts" }] } });
  assert.equal(await hostOffersSpeech(bridge), true);
  assert.deepEqual(calls, []);
});

test("reads only account voices, deduplicates concurrent loads, and reports denial", async () => {
  const f = fixture();
  const pending = f.catalog.load();
  assert.equal(f.catalog.load(), pending);
  await nextTurn();
  assert.deepEqual(f.calls, [["request-id", "account.voices", {}]]);
  f.resolve({ ok: false, error: "DENIED" });
  await pending;
  assert.deepEqual(f.changes, [[[], "DENIED"]]);
});

test("invalidation drops late account data and cancels pending work", async () => {
  const f = fixture();
  const pending = f.catalog.load();
  await nextTurn();
  f.invalidate();
  f.resolve({ ok: true, value: { voices: [{ id: "old", name: "Old voice" }] } });
  await pending;
  assert.deepEqual(f.changes, [[[], "STALE_CONTEXT"]]);
  assert.deepEqual(f.calls.at(-1), ["cancel", "request-id"]);
  assert.equal(f.catalog.load(true), undefined);
});

test("approved voices are marked as belonging to the host", async () => {
  const f = fixture();
  const pending = f.catalog.load();
  await nextTurn();
  f.resolve({ ok: true, value: { voices: [{ id: "voice", name: "Voice" }], voiceScope: "scope", channel: "plan", region: "cn" } });
  await pending;
  assert.deepEqual(f.changes, [[[{ id: "voice", name: "Voice", kind: "host" }], "", { scope: "scope", channel: "plan", region: "cn" }]]);
  assert.equal(f.catalog.load(), undefined);
});

test("paid speech never retries or resolves a cancelled late provider result", async () => {
  const calls = [];
  let finish;
  const speech = createHostSpeech({
    invoke(...args) { calls.push(args); return new Promise(resolve => { finish = resolve; }); },
    cancel(id) { calls.push(["cancel", id]); },
  }, () => "request-id");
  const parameters = { voice: "unchanged-id", text: "Fixture", format: "wav" };
  const pending = speech.speak("selected-model", parameters);
  await assert.rejects(speech.speak("selected-model", parameters), /正在处理/u);
  speech.cancel();
  finish({ ok: true, value: { type: "audio", mimeType: "audio/wav", data: "AQID" } });
  await assert.rejects(pending, /已取消/u);
  assert.deepEqual(calls, [["request-id", "model.tts", { model: "selected-model", parameters }], ["cancel", "request-id"]]);
  for (const [code, text] of [["DENIED", /未授权/u], ["UNAVAILABLE", /无法/u]]) {
    const denied = speech.speak("selected-model", parameters);
    finish({ ok: false, error: code });
    await assert.rejects(denied, text);
  }
  assert.equal(calls.filter(call => call[1] === "model.tts").length, 3);
});
