import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test, { after } from "node:test";
import { createSession, sessionName, setSessionCookie } from "../server/session.ts";

const secret = "test-session-secret-with-at-least-32-bytes";
const previousSecret = process.env.UCL_SESSION_SECRET;
process.env.UCL_SESSION_SECRET = secret;

after(() => {
  if (previousSecret === undefined) delete process.env.UCL_SESSION_SECRET;
  else process.env.UCL_SESSION_SECRET = previousSecret;
});

function requestWithCookie(token) {
  return { headers: { cookie: `ucl_session=${token}` } };
}

test("accepts a valid signed session for a known member", () => {
  assert.equal(sessionName(requestWithCookie(createSession("Shiuu"))), "Shiuu");
});

test("sets a persistent 400-day HTTP-only cookie with the expected security flags", () => {
  const headers = {};
  const token = createSession("Shiuu");
  const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
  setSessionCookie({ setHeader: (name, value) => { headers[name] = value; } }, token, true);

  assert.ok(payload.expiresAt >= Math.floor(Date.now() / 1000) + 34560000 - 1);
  assert.ok(payload.expiresAt <= Math.floor(Date.now() / 1000) + 34560000 + 1);
  assert.match(headers["Set-Cookie"], /Max-Age=34560000/);
  assert.match(headers["Set-Cookie"], /HttpOnly/);
  assert.match(headers["Set-Cookie"], /SameSite=Strict/);
  assert.match(headers["Set-Cookie"], /Secure/);
});

test("rejects a session whose signed name was changed", () => {
  const [payload, signature] = createSession("Shiuu").split(".");
  const changedPayload = Buffer.from(
    JSON.stringify({ name: "Dev", expiresAt: JSON.parse(Buffer.from(payload, "base64url").toString()).expiresAt }),
  ).toString("base64url");

  assert.equal(sessionName(requestWithCookie(`${changedPayload}.${signature}`)), null);
});

test("rejects a correctly signed but expired session", () => {
  const payload = Buffer.from(JSON.stringify({
    name: "Shiuu",
    expiresAt: Math.floor(Date.now() / 1000) - 1,
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");

  assert.equal(sessionName(requestWithCookie(`${payload}.${signature}`)), null);
});
