import assert from "node:assert/strict";
import test, { after } from "node:test";
import { setFirestoreForTesting } from "../server/firebaseAdmin.ts";
import { FakeFirestore } from "./firestore.fake.mjs";
import { USERS } from "../src/users.ts";

const secret = "test-session-secret-with-at-least-32-bytes";
process.env.UCL_SESSION_SECRET = secret;
after(() => delete process.env.UCL_SESSION_SECRET);

const futureKickoff = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
const pastKickoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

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

const { createSession } = await import("../server/session.ts");

function sessionCookie(name) {
  return `ucl_session=${createSession(name)}`;
}

function predictionRecord(overrides = {}) {
  // Internally consistent: home team "10" scores 2, away team "20" scores 0;
  // scorer goals total 2 == hs + as, matching each team's predicted score.
  const base = {
    user: USERS[0],
    matchId: "401915364",
    home: "10",
    away: "20",
    winner: "10",
    hs: 2,
    as: 0,
    scorers: [{ name: "Player", team: "10", goals: 2 }],
    season: 2026,
  };
  return { ...base, ...overrides };
}

function predictionKey(matchId, user) {
  return `${matchId}_${user}`;
}

function predictBody(submitted) {
  return { action: "set", key: "ucl_preds", value: JSON.stringify(submitted) };
}

function mockEspn({ kickoff = futureKickoff, season = 2026, home = "10", away = "20", state = "pre", status = "STATUS_SCHEDULED" } = {}) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => ({
    ok: true,
    json: async () => ({
      header: {
        id: "401915364",
        season: { year: season },
        competitions: [{
          date: kickoff,
          status: { type: { name: status, state } },
          competitors: [
            { homeAway: "home", team: { id: home } },
            { homeAway: "away", team: { id: away } },
          ],
        }],
      },
    }),
  });
  return () => { globalThis.fetch = originalFetch; };
}

async function handlerWithDb(db) {
  setFirestoreForTesting(db);
  return (await import("../api/db.ts")).default;
}
async function freshHandler() {
  return handlerWithDb(new FakeFirestore());
}

test("GET /api/db without a session returns 401", async () => {
  const handler = await freshHandler();
  const res = capture();
  await handler({ method: "GET", query: { key: "ucl_preds" } }, res);
  assert.equal(res.code, 401);
});

test("GET /api_db returns an empty prediction map for an empty collection", async () => {
  const handler = await freshHandler();
  const res = capture();
  await handler({ method: "GET", headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" }, query: { key: "ucl_preds" } }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.key, "ucl_preds");
  assert.deepEqual(JSON.parse(res.body.value), {});
});

test("GET /api_db tags legacy documents (no season field) with the active season", async () => {
  const db = new FakeFirestore();
  const handler = await handlerWithDb(db);
  // Seed a legacy prediction document without a season field.
  const docId = predictionKey("match-9", USERS[0]);
  await db.collection("ucl_predictions").doc(docId).create({
    user: USERS[0], matchId: "match-9", home: "10", away: "20",
    winner: "10", hs: 1, as: 0, scorers: [{ name: "Player", team: "10", goals: 1 }],
  });
  const res = capture();
  await handler({ method: "GET", headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" }, query: { key: "ucl_preds" } }, res);
  assert.equal(res.code, 200);
  const predictions = JSON.parse(res.body.value);
  assert.equal(predictions[docId].season, new Date().getUTCMonth() >= 6 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1);
  // The seeded document should have been updated in place to carry the active season.
  assert.equal(db.collection("ucl_predictions").doc(docId).data().season, predictions[docId].season);
});

test("POST /api_db with an invalid key returns 400", async () => {
  const handler = await freshHandler();
  const res = capture();
  await handler({ method: "POST", headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" }, body: { action: "set", key: "other", value: "{}" } }, res);
  assert.equal(res.code, 400);
});

test("POST /api_db with no own prediction returns 400", async () => {
  const handler = await freshHandler();
  const res = capture();
  await handler({
    method: "POST",
    headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
    body: predictBody({ [predictionKey("match-1", USERS[1])]: predictionRecord({ user: USERS[1] }) }),
  }, res);
  assert.equal(res.code, 400);
  assert.equal(res.body.error, "No prediction for this signed-in name was submitted.");
});

test("POST /api_db with an invalid prediction record returns 400", async () => {
  const handler = await freshHandler();
  const res = capture();
  await handler({
    method: "POST",
    headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
    body: predictBody({ [predictionKey(predictionRecord().matchId, USERS[0])]: { ...predictionRecord(), hs: "not-a-number" } }),
  }, res);
  assert.equal(res.code, 400);
});

test("POST /api_db with scorer totals that do not match team scores returns 400", async () => {
  const handler = await freshHandler();
  const res = capture();
  const prediction = predictionRecord();
  // Aggregate scorer goals (3) match hs+as (2+1), but home-team scorer total (3)
  // exceeds the predicted home score (2), so per-team totals mismatch.
  await handler({
    method: "POST",
    headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
    body: predictBody({ [predictionKey(prediction.matchId, USERS[0])]: { ...prediction, hs: 2, as: 1, scorers: [{ name: "Player", team: "10", goals: 3 }] } }),
  }, res);
  assert.equal(res.code, 400);
  assert.equal(res.body.error, "Goalscorer picks must match each team's predicted score.");
});

test("POST /api_db rejecting an edit to an existing prediction returns 409", async () => {
  const db = new FakeFirestore();
  const handler = await handlerWithDb(db);
  const prediction = predictionRecord();
  const docId = predictionKey(prediction.matchId, prediction.user);
  await db.collection("ucl_predictions").doc(docId).create(prediction);
  const res = capture();
  await handler({
    method: "POST",
    headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
    body: predictBody({ [docId]: { ...prediction, hs: 3, as: 1, scorers: [{ name: "Player", team: "10", goals: 3 }, { name: "Player2", team: "20", goals: 1 }] } }),
  }, res);
  assert.equal(res.code, 409);
  assert.equal(res.body.error, "Predictions are locked after submission.");
});

test("POST /api_db saving a brand-new prediction succeeds when before kickoff", async () => {
  const restore = mockEspn();
  try {
    const handler = await freshHandler();
    const res = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [predictionKey(predictionRecord().matchId, USERS[0])]: predictionRecord() }),
    }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.ok, true);
  } finally {
    restore();
  }
});

test("POST /api_db when the match has started returns 409", async () => {
  const restore = mockEspn({ state: "post", status: "STATUS_FINAL" });
  try {
    const handler = await freshHandler();
    const res = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [predictionKey(predictionRecord().matchId, USERS[0])]: predictionRecord() }),
    }, res);
    assert.equal(res.code, 409);
  } finally {
    restore();
  }
});

test("POST /api_db with season/team mismatch returns 400", async () => {
  const restore = mockEspn({ season: 2025, home: "99" });
  try {
    const handler = await freshHandler();
    const res = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [predictionKey(predictionRecord().matchId, USERS[0])]: predictionRecord() }),
    }, res);
    assert.equal(res.code, 400);
  } finally {
    restore();
  }
});

test("POST /api_db after the kickoff deadline returns 409", async () => {
  const restore = mockEspn({ kickoff: pastKickoff });
  try {
    const handler = await freshHandler();
    const res = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [predictionKey(predictionRecord().matchId, USERS[0])]: predictionRecord() }),
    }, res);
    assert.equal(res.code, 409);
    assert.equal(res.body.error, "Prediction deadline passed. Submissions close at kickoff.");
  } finally {
    restore();
  }
});

test("POST /api_db duplicate create returns 409", async () => {
  const restore = mockEspn();
  try {
    const handler = await freshHandler();
    const prediction = predictionRecord();
    const key = predictionKey(prediction.matchId, prediction.user);
    const res1 = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [key]: prediction }),
    }, res1);
    assert.equal(res1.code, 200);
    const res2 = capture();
    await handler({
      method: "POST",
      headers: { cookie: sessionCookie(USERS[0]), origin: "http://localhost", host: "localhost" },
      body: predictBody({ [key]: { ...prediction, hs: 3, as: 1, scorers: [{ name: "Player", team: "10", goals: 3 }, { name: "Player2", team: "20", goals: 1 }] } }),
    }, res2);
    assert.equal(res2.code, 409);
  } finally {
    restore();
  }
});
