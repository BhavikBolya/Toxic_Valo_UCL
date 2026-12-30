import assert from "node:assert/strict";
import test from "node:test";
import { mapPredictionDocuments, predictionDocumentId, predictionKey } from "../src/predictions.ts";

const record = {
  user: "Shiuu",
  matchId: "match-42",
  home: "home-team",
  away: "away-team",
  winner: "draw",
  hs: 0,
  as: 0,
  scorers: [],
};

test("maps a named Firestore prediction record to the app prediction key", () => {
  const id = predictionDocumentId(record.matchId, record.user);
  const mapped = mapPredictionDocuments([{ id, data: record }]);

  assert.equal(id, "match-42_Shiuu");
  assert.deepEqual(Object.keys(mapped), [predictionKey("match-42", "Shiuu")]);
  assert.equal(mapped["match-42_Shiuu"].hs, 0);
});

test("rejects malformed or mis-owned prediction records rather than silently loading them", () => {
  assert.throws(
    () => mapPredictionDocuments([{ id: "wrong-id", data: record }]),
    /invalid values/,
  );
  assert.throws(
    () => mapPredictionDocuments([{ id: "match-42_Unknown", data: { ...record, user: "Unknown" } }]),
    /invalid values/,
  );
  assert.throws(
    () => mapPredictionDocuments([{ id: "match-42_Shiuu", data: { ...record, hs: 1 } }]),
    /does not match its stored score/,
  );
});
