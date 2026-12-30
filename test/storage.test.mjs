import assert from "node:assert/strict";
import test from "node:test";
import storage from "../src/storage.ts";

function createLocalStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("shared prediction storage writes and reads the JSON prediction document", async (t) => {
  globalThis.localStorage = createLocalStorage();
  let savedValue = null;
  let postedBody;
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (init.method === "POST") {
      postedBody = JSON.parse(init.body);
      savedValue = postedBody.value;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ value: savedValue }), { status: 200 });
  });

  const value = JSON.stringify({
    "fixture-1_Bhavik": {
      winner: "home",
      hs: "2",
      as: "1",
      scorers: [{ name: "Player", team: "home", goals: 2 }],
      user: "Bhavik",
      matchId: "fixture-1",
    },
  });
  const saved = await storage.set("ucl_preds", value);
  const loaded = await storage.get("ucl_preds");

  assert.equal(saved.shared, true);
  assert.deepEqual(postedBody, { action: "set", key: "ucl_preds", value });
  assert.equal(loaded.shared, true);
  assert.equal(loaded.value, value);
  assert.equal("points" in JSON.parse(loaded.value), false);
});

test("failed shared writes fall back to local storage and report device-only status", async (t) => {
  globalThis.localStorage = createLocalStorage();
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });

  const value = JSON.stringify({ "fixture-1_Shiuu": { hs: "0", as: "0" } });
  const saved = await storage.set("ucl_preds", value);
  const loaded = await storage.get("ucl_preds");

  assert.equal(saved.shared, false);
  assert.match(saved.error, /offline/);
  assert.equal(loaded.shared, false);
  assert.equal(loaded.value, value);
  assert.match(loaded.error, /offline/);
});

test("local backups are cleared after successful shared deletes", async (t) => {
  globalThis.localStorage = createLocalStorage();
  globalThis.localStorage.setItem("ucl_preds", "backup");
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

  const result = await storage.delete("ucl_preds");

  assert.equal(result.shared, true);
  assert.equal(globalThis.localStorage.getItem("ucl_preds"), null);
});
