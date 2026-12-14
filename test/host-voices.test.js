import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostVoiceCatalog } from "../webui/host-voices.js";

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
  return { calls, changes, catalog, resolve: value => resolve(value), invalidate: () => listener({ status: "invalidated" }) };
}

test("no bridge preserves the independent WebUI path", () => {
  assert.equal(createHostVoiceCatalog(undefined, assert.fail), null);
});

test("reads only account voices, deduplicates concurrent loads, and reports denial", async () => {
  const f = fixture();
  const pending = f.catalog.load();
  assert.equal(f.catalog.load(), pending);
  await Promise.resolve();
  assert.deepEqual(f.calls, [["request-id", "account.voices", {}]]);
  f.resolve({ ok: false, error: "DENIED" });
  await pending;
  assert.deepEqual(f.changes, [[[], "DENIED"]]);
});

test("invalidation drops late account data and cancels pending work", async () => {
  const f = fixture();
  const pending = f.catalog.load();
  await Promise.resolve();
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
  await Promise.resolve();
  f.resolve({ ok: true, value: { voices: [{ id: "voice", name: "Voice" }] } });
  await pending;
  assert.deepEqual(f.changes, [[[ { id: "voice", name: "Voice", kind: "host" } ], ""]]);
  assert.equal(f.catalog.load(), undefined);
});
