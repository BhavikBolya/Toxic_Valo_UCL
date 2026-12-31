import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createSession } from "../server/session.ts";
import { setFirestoreForTesting } from "../server/firebaseAdmin.ts";
import { FakeFirestore } from "./firestore.fake.mjs";

const secret = "test-session-secret-with-at-least-32-bytes";
const codes = { Katkar: "code-katkar", Kenkre: "code-kenkre", Samar: "code-samar", Sharvil: "code-sharvil", Dev: "code-dev", Bhavik: "code-bhavik", Hrishil: "code-hrishil", Shiuu: "code-shiuu" };

const previousSecret = process.env.UCL_SESSION_SECRET;
const previousCodes = process.env.UCL_MEMBER_CODES;
process.env.UCL_SESSION_SECRET = secret;
process.env.UCL_MEMBER_CODES = JSON.stringify(codes);

after(() => {
  if (previousSecret === undefined) delete process.env.UCL_SESSION_SECRET;
  else process.env.UCL_SESSION_SECRET = previousSecret;
  if (previousCodes === undefined) delete process.env.UCL_MEMBER_CODES;
  else process.env.UCL_MEMBER_CODES = previousCodes;
});

function capture() {
  const headers = {};
  const res = {
    code: 0,
    body: null,
    headers,
    setHeader(name, value) { headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
    end() {},
  };
  return res;
}

test("GET /api/auth without a cookie returns 401", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const res = capture();
  await handler({ method: "GET" }, res);
  assert.equal(res.code, 401);
  assert.equal(res.body.error, "No active session.");
});

test("GET /api/auth with a valid session returns the name and sets a fresh cookie", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const token = createSession("Katkar");
  const res = capture();
  await handler({ method: "GET", headers: { cookie: `ucl_session=${token}` } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.name, "Katkar");
  assert.match(res.headers["Set-Cookie"], /ucl_session=/);
  assert.match(res.headers["Set-Cookie"], /HttpOnly/);
  assert.match(res.headers["Set-Cookie"], /SameSite=Strict/);
});

test("GET /api_auth with a tampered session returns 401", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const [payload, signature] = createSession("Katkar").split(".");
  const changedPayload = Buffer.from(
    JSON.stringify({ name: "Kenkre", expiresAt: Math.floor(Date.now() / 1000) + 34560000 }),
  ).toString("base64url");
  const res = capture();
  await handler({ method: "GET", headers: { cookie: `ucl_session=${changedPayload}.${signature}` } }, res);
  assert.equal(res.code, 401);
});

test("POST /api_auth with a cross-origin request returns 403", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const res = capture();
  await handler({
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: { action: "login", name: "Katkar", code: "code-katkar" },
  }, res);
  assert.equal(res.code, 403);
  assert.equal(res.body.error, "Cross-origin request rejected.");
});

test("POST /api_auth login with a valid code returns 200 and a cookie", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const res = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
    body: { action: "login", name: "Katkar", code: "code-katkar" },
  }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.name, "Katkar");
  assert.match(res.headers["Set-Cookie"], /ucl_session=/);
});

test("POST /api_auth login with a wrong code returns 401", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const res = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
    body: { action: "login", name: "Katkar", code: "wrong-code" },
  }, res);
  assert.equal(res.code, 401);
  assert.equal(res.body.error, "Invalid name or friend code.");
});

test("POST /api_auth logout clears the cookie", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  const res = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
    body: { action: "logout" },
  }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.ok, true);
  assert.match(res.headers["Set-Cookie"], /Max-Age=0/);
});

test("POST /api_auth rate limit rejects after 30 attempts in a window", async () => {
  setFirestoreForTesting(new FakeFirestore());
  const handler = (await import("../api/auth.ts")).default;
  // First 29 attempts with wrong codes are recorded but not rate-limited yet.
  for (let i = 0; i < 29; i += 1) {
    const res = capture();
    await handler({
      method: "POST",
      headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
      body: { action: "login", name: "Katkar", code: "wrong-code" },
    }, res);
    assert.equal(res.code, 401);
  }
  // The 30th attempt fills the window to the max.
  const res30 = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    body: { action: "login", name: "Katkar", code: "wrong-code" },
  }, res30);
  assert.equal(res30.code, 401);
  // The 31st attempt is rate limited.
  const res31 = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
    body: { action: "login", name: "Katkar", code: "wrong-code" },
  }, res31);
  assert.equal(res31.code, 429);
  assert.equal(res31.body.error, "Too many code attempts. Try again in 15 minutes.");
  // A different IP is not affected.
  const resOther = capture();
  await handler({
    method: "POST",
    headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json", "x-forwarded-for": "9.9.9.9" },
    body: { action: "login", name: "Katkar", code: "code-katkar" },
  }, resOther);
  assert.equal(resOther.code, 200);
});
