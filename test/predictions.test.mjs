import assert from "node:assert/strict";
import test from "node:test";
import {
  availablePredictionSeasons,
  mapPredictionDocuments,
  predictionDocumentId,
  predictionKey,
  scorerTotalsMatchTeamScores,
} from "../src/predictions.ts";

const record = {
  user: "Shiuu",
  matchId: "match-42",
  home: "home-team",
  away: "away-team",
  winner: "draw",
  hs: 0,
  as: 0,
  scorers: [],
  season: 2026,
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

test("scorer goal totals must match each predicted team's score", () => {
  const prediction = {
    ...record,
    home: "home-team",
    away: "away-team",
    hs: 3,
    as: 2,
    scorers: [
      { name: "Home scorer", team: "home-team", goals: 3 },
      { name: "Away scorer", team: "away-team", goals: 2 },
    ],
  };
  assert.equal(scorerTotalsMatchTeamScores(prediction), true);
  assert.equal(scorerTotalsMatchTeamScores({
    ...prediction,
    scorers: [
      { name: "Home scorer", team: "home-team", goals: 5 },
    ],
  }), false);
});

test("season options include only the active season and seasons with saved predictions", () => {
  const archived = { ...record, matchId: "match-25", season: 2025 };
  const future = { ...record, matchId: "match-27", season: 2027 };
  const predictions = {
    [predictionKey(record.matchId, record.user)]: record,
    [predictionKey(archived.matchId, archived.user)]: archived,
    [predictionKey(future.matchId, future.user)]: future,
  };

  assert.deepEqual(availablePredictionSeasons(predictions, 2026), [2026, 2025]);
  assert.deepEqual(availablePredictionSeasons({}, 2026), [2026]);
});
