import assert from "node:assert/strict";
import test from "node:test";

process.env.FIREBASE_PROJECT_ID = "test-project";
const { default: handler } = await import("../api/db.ts");

function invoke(req) {
  const response = {
    headers: {},
    statusCode: 200,
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    },
  };
  return handler(req, response).then(() => response);
}

test("Firestore proxy persists and retrieves the shared prediction document", async (t) => {
  const documents = new Map();
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = String(url);
    if (init.method === "PATCH") {
      documents.set(path.split("/").pop().split("?")[0], JSON.parse(init.body));
      return new Response("{}", { status: 200 });
    }
    if (init.method === "DELETE") {
      documents.delete(path.split("/").pop());
      return new Response(null, { status: 200 });
    }
    const key = path.split("/").pop();
    const document = documents.get(key);
    return document
      ? new Response(JSON.stringify(document), { status: 200 })
      : new Response(null, { status: 404 });
  });

  const value = JSON.stringify({ "fixture-1_Shiuu": { hs: "0", as: "0", matchId: "fixture-1" } });
  const written = await invoke({
    method: "POST",
    body: { action: "set", key: "ucl_preds", value },
  });
  const read = await invoke({ method: "GET", query: { key: "ucl_preds" } });

  assert.equal(written.statusCode, 200);
  assert.equal(read.statusCode, 200);
  assert.equal(read.body.value, value);
  assert.equal(JSON.parse(read.body.value)["fixture-1_Shiuu"].hs, "0");
});

test("Firestore proxy rejects invalid keys and unsupported methods", async () => {
  const invalidKey = await invoke({ method: "GET", query: { key: "other" } });
  const unsupportedMethod = await invoke({ method: "DELETE" });

  assert.equal(invalidKey.statusCode, 400);
  assert.equal(unsupportedMethod.statusCode, 405);
});
