import assert from "node:assert/strict";
import test from "node:test";
import handler from "../api/espn.ts";

function activeSeason() {
  const now = new Date();
  return now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

function responseCapture() {
  return {
    code: 0,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("requests standings for the selected historical season", async () => {
  const originalFetch = globalThis.fetch;
  const season = activeSeason() - 1;
  let requestUrl = "";
  globalThis.fetch = async (input) => {
    requestUrl = String(input);
    return {
      ok: true,
      json: async () => ({
        children: [{
          standings: {
            entries: [{
              team: { id: "team-1" },
              stats: [
                { name: "rank", value: 1 },
                { name: "gamesPlayed", value: 8 },
                { name: "points", value: 21 },
              ],
            }],
          },
        }],
      }),
    };
  };
  try {
    const res = responseCapture();
    await handler({ method: "GET", query: { resource: "standings", season: String(season) } }, res);

    assert.equal(res.code, 200);
    assert.match(requestUrl, new RegExp(`/standings\\?season=${season}$`));
    assert.equal(res.body.standings[0].points, 21);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("historical fixture responses exclude other seasons and skip current scoreboard discovery", async () => {
  const originalFetch = globalThis.fetch;
  const season = activeSeason() - 1;
  const event = (id, eventSeason, homeId, awayId) => ({
    id,
    season: { year: eventSeason },
    date: `${eventSeason}-02-01T20:00Z`,
    competitions: [{
      date: `${eventSeason}-02-01T20:00Z`,
      status: { type: { name: "STATUS_SCHEDULED", state: "pre" } },
      competitors: [
        { homeAway: "home", team: { id: homeId, displayName: "Home", abbreviation: "H" } },
        { homeAway: "away", team: { id: awayId, displayName: "Away", abbreviation: "A" } },
      ],
    }],
  });
  const historicEvent = event("401", season, "1", "2");
  const currentEvent = event("402", activeSeason(), "3", "4");
  let scoreboardCalls = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/teams?season=")) {
      return {
        ok: true,
        json: async () => ({
          sports: [{ leagues: [{ teams: [{ team: { id: "1", displayName: "Home", abbreviation: "H" } }] }] }],
        }),
      };
    }
    if (url.includes("/schedule?season=")) {
      return { ok: true, json: async () => ({ events: [historicEvent, currentEvent] }) };
    }
    if (url.includes("/scoreboard?")) {
      scoreboardCalls += 1;
      return { ok: true, json: async () => ({ events: [currentEvent] }) };
    }
    throw new Error(`Unexpected ESPN request: ${url}`);
  };
  try {
    const res = responseCapture();
    await handler({ method: "GET", query: { resource: "fixtures", season: String(season) } }, res);

    assert.equal(res.code, 200);
    assert.deepEqual(res.body.fixtures.map((match) => match.id), ["401"]);
    assert.equal(scoreboardCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
