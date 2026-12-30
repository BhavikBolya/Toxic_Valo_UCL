import assert from "node:assert/strict";
import test from "node:test";
import { isBeforeKickoff, parseUclFixtureSummary } from "../server/fixture.ts";

const summary = {
  header: {
    id: "401915364",
    season: { year: 2026 },
    competitions: [{
      date: "2027-01-19T17:45Z",
      status: { type: { name: "STATUS_SCHEDULED", state: "pre" } },
      competitors: [
        { homeAway: "home", team: { id: "2980" } },
        { homeAway: "away", team: { id: "1068" } },
      ],
    }],
  },
};

test("parses the official UCL kickoff and team IDs", () => {
  assert.deepEqual(parseUclFixtureSummary(summary, 401915364), {
    kickoffAt: Date.parse("2027-01-19T17:45:00Z"),
    season: 2026,
    home: "2980",
    away: "1068",
    status: "STATUS_SCHEDULED",
    state: "pre",
  });
});

test("rejects a summary for a different match or an invalid kickoff", () => {
  assert.throws(() => parseUclFixtureSummary(summary, 401915365), /different match/);
  assert.throws(
    () => parseUclFixtureSummary({
      ...summary,
      header: { ...summary.header, competitions: [{ ...summary.header.competitions[0], date: "not-a-date" }] },
    }, 401915364),
    /invalid kickoff time/,
  );
});

test("compares the cutoff as one instant regardless of the submitter's timezone", () => {
  const kickoff = Date.parse("2027-01-19T17:45:00Z");
  assert.equal(isBeforeKickoff(kickoff, Date.parse("2027-01-19T12:44:59.999-05:00")), true);
  assert.equal(isBeforeKickoff(kickoff, Date.parse("2027-01-19T12:45:00-05:00")), false);
  assert.equal(isBeforeKickoff(kickoff, Date.parse("2027-01-19T12:45:00.001-05:00")), false);
});

test("invalid timing data never opens the prediction window", () => {
  assert.equal(isBeforeKickoff(Number.NaN, Date.now()), false);
  assert.equal(isBeforeKickoff(Date.now() + 1000, Number.NaN), false);
});
