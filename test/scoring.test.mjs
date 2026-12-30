import assert from "node:assert/strict";
import test from "node:test";
import { actualResult, calculatePoints } from "../src/scoring.ts";

const finishedMatch = {
  id: "match-1",
  fixtureId: 1,
  home: "home",
  away: "away",
  date: "2026-01-01T20:00:00Z",
  stage: "League phase",
  status: "finished",
  homeScore: 2,
  awayScore: 1,
  wentToExtraTime: false,
};

const prediction = (overrides = {}) => ({
  winner: "home",
  hs: "2",
  as: "1",
  scorers: [],
  ...overrides,
});

test("points are withheld until the match is finished with a final score", () => {
  assert.equal(calculatePoints(prediction(), { ...finishedMatch, status: "live" }), null);
  assert.equal(calculatePoints(prediction(), { ...finishedMatch, homeScore: null }), null);
});

test("correct result scores one point and exact score adds two", () => {
  assert.deepEqual(calculatePoints(prediction({ hs: "1", as: "0" }), finishedMatch), { points: 1, slam: false });
  assert.deepEqual(calculatePoints(prediction(), finishedMatch), { points: 3, slam: false });
  assert.deepEqual(calculatePoints(prediction({ winner: "away" }), finishedMatch), { points: 2, slam: false });
});

test("draws are a distinct correct result", () => {
  const draw = { ...finishedMatch, homeScore: 1, awayScore: 1 };
  assert.equal(actualResult(draw), "draw");
  assert.deepEqual(calculatePoints(prediction({ winner: "draw", hs: "1", as: "1" }), draw), { points: 3, slam: false });
  assert.deepEqual(calculatePoints(prediction({ winner: "home", hs: "1", as: "1" }), draw), { points: 2, slam: false });
});

test("correct scorer identity ignores case and diacritics, but requires the same team", () => {
  const actual = [{ name: "Kylian Mbappé", team: "home", goals: 2 }];
  const points = calculatePoints(
    prediction({ hs: "1", as: "0", scorers: [{ name: "KYLIAN MBAPPE", team: "home", goals: 1 }] }),
    finishedMatch,
    { scorers: actual, extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  );
  assert.deepEqual(points, { points: 2, slam: false });
  assert.deepEqual(calculatePoints(
    prediction({ hs: "1", as: "0", scorers: [{ name: "Kylian Mbappé", team: "away", goals: 1 }] }),
    finishedMatch,
    { scorers: actual, extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  ), { points: 1, slam: false });
});

test("goalscorer credit is per correctly identified scorer, not number of goals", () => {
  const points = calculatePoints(
    prediction({ hs: "1", as: "0", scorers: [{ name: "Player", team: "home", goals: 2 }] }),
    finishedMatch,
    { scorers: [{ name: "Player", team: "home", goals: 2 }], extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  );
  assert.deepEqual(points, { points: 2, slam: false });
});

test("grand slam doubles the whole subtotal only when exact score and every predicted scorer are correct", () => {
  const scorer = [{ name: "Player", team: "home", goals: 1 }];
  assert.deepEqual(calculatePoints(
    prediction({ scorers: scorer }),
    finishedMatch,
    { scorers: scorer, extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  ), { points: 8, slam: true });
  assert.deepEqual(calculatePoints(prediction(), finishedMatch, { scorers: [], extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true }), { points: 3, slam: false });
  assert.deepEqual(calculatePoints(
    prediction({
      scorers: [
        { name: "Player", team: "home", goals: 1 },
        { name: "Incorrect", team: "away", goals: 1 },
      ],
    }),
    finishedMatch,
    {
      scorers: [{ name: "Player", team: "home", goals: 1 }],
      extraTimeGoals: { home: 0, away: 0 },
      regulationScoreAvailable: true,
    },
  ), { points: 4, slam: false });
  assert.deepEqual(calculatePoints(
    prediction({ hs: "1", as: "0", scorers: scorer }),
    finishedMatch,
    { scorers: scorer, extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  ), { points: 2, slam: false });
});

test("duplicate predictions cannot score against the same actual scorer entry twice", () => {
  const duplicate = { name: "Player", team: "home", goals: 1 };
  const points = calculatePoints(
    prediction({ hs: "1", as: "0", scorers: [duplicate, duplicate] }),
    finishedMatch,
    { scorers: [duplicate], extraTimeGoals: { home: 0, away: 0 }, regulationScoreAvailable: true },
  );
  assert.deepEqual(points, { points: 2, slam: false });
});

test("high-score predictions lose one point for each wrong scorer only above both thresholds", () => {
  const actualEvents = {
    scorers: [{ name: "Correct", team: "home", goals: 1 }],
    extraTimeGoals: { home: 0, away: 0 },
    regulationScoreAvailable: true,
  };
  const highScoreMatch = { ...finishedMatch, homeScore: 4, awayScore: 1 };
  assert.deepEqual(calculatePoints(
    prediction({ hs: 4, as: 2, scorers: [
      { name: "Correct", team: "home", goals: 1 },
      { name: "Wrong", team: "away", goals: 1 },
    ] }),
    highScoreMatch,
    actualEvents,
  ), { points: 1, slam: false });

  const fourTotalGoals = { ...finishedMatch, homeScore: 4, awayScore: 0 };
  assert.deepEqual(calculatePoints(
    prediction({ hs: 4, as: 0, scorers: [{ name: "Wrong", team: "away", goals: 1 }] }),
    fourTotalGoals,
    actualEvents,
  ), { points: 3, slam: false });

  const noTeamOverThree = { ...finishedMatch, homeScore: 3, awayScore: 2 };
  assert.deepEqual(calculatePoints(
    prediction({ hs: 3, as: 2, scorers: [{ name: "Wrong", team: "away", goals: 1 }] }),
    noTeamOverThree,
    actualEvents,
  ), { points: 3, slam: false });
});

test("extra-time matches score result and exact score from 90 minutes but include extra-time scorers", () => {
  const match = {
    ...finishedMatch,
    homeScore: 2,
    awayScore: 3,
    wentToExtraTime: true,
  };
  const events = {
    scorers: [{ name: "Extra-time scorer", team: "home", goals: 1 }],
    extraTimeGoals: { home: 1, away: 0 },
    regulationScoreAvailable: true,
  };
  assert.deepEqual(calculatePoints(
    prediction({
      winner: "away",
      hs: 1,
      as: 3,
      scorers: [{ name: "Extra-time scorer", team: "home", goals: 1 }],
    }),
    match,
    events,
  ), { points: 8, slam: true });
  assert.equal(calculatePoints(prediction(), match), null);
});
