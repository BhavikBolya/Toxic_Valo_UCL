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
  historicEvent.competitions[0].status = { period: 4, type: { name: "STATUS_FINAL_AET", state: "post" } };
  historicEvent.competitions[0].competitors[0].score = "2";
  historicEvent.competitions[0].competitors[1].score = "3";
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
    assert.equal(res.body.fixtures[0].wentToExtraTime, true);
    assert.equal(scoreboardCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("completed extra-time events return all scorers and separate extra-time goals", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      header: {
        competitions: [{
          status: { period: 4, type: { name: "STATUS_FINAL_AET" } },
          competitors: [
            { homeAway: "home", team: { id: "86" } },
            { homeAway: "away", team: { id: "363" } },
          ],
        }],
      },
      keyEvents: [
        {
          scoringPlay: true,
          period: { number: 2 },
          team: { id: "363" },
          participants: [{ athlete: { displayName: "Timo Werner" } }],
        },
        {
          scoringPlay: true,
          period: { number: 3 },
          team: { id: "86" },
          participants: [{ athlete: { displayName: "Karim Benzema" } }],
        },
      ],
    }),
  });
  try {
    const res = responseCapture();
    await handler({ method: "GET", query: { resource: "events", fixture: "633241" } }, res);

    assert.equal(res.code, 200);
    assert.deepEqual(res.body, {
      scorers: [
        { name: "Timo Werner", team: "363", goals: 1 },
        { name: "Karim Benzema", team: "86", goals: 1 },
      ],
      extraTimeGoals: { home: 1, away: 0 },
      regulationScoreAvailable: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("active-season fixture discovery includes matches more than 14 days ahead", async () => {
  const originalFetch = globalThis.fetch;
  const season = activeSeason();
  const futureDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  const futureDateKey = futureDate.toISOString().slice(0, 10).replace(/-/g, "");
  const futureEvent = {
    id: "401900000",
    season: { year: season },
    date: futureDate.toISOString(),
    competitions: [{
      date: futureDate.toISOString(),
      status: { type: { name: "STATUS_SCHEDULED", state: "pre" } },
      competitors: [
        { homeAway: "home", team: { id: "1", displayName: "Home", abbreviation: "H" } },
        { homeAway: "away", team: { id: "2", displayName: "Away", abbreviation: "A" } },
      ],
    }],
  };
  const requestedDates = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/teams?season=")) {
      return {
        ok: true,
        json: async () => ({
          sports: [{ leagues: [{ teams: [
            { team: { id: "1", displayName: "Home", abbreviation: "H" } },
            { team: { id: "2", displayName: "Away", abbreviation: "A" } },
          ] }] }],
        }),
      };
    }
    if (url.includes("/schedule?season=")) {
      return { ok: true, json: async () => ({ events: [] }) };
    }
    if (url.includes("/scoreboard?")) {
      const requestedDate = new URL(url).searchParams.get("dates");
      requestedDates.push(requestedDate);
      return { ok: true, json: async () => ({ events: requestedDate === futureDateKey ? [futureEvent] : [] }) };
    }
    throw new Error(`Unexpected ESPN request: ${url}`);
  };
  try {
    const res = responseCapture();
    await handler({ method: "GET", query: { resource: "fixtures", season: String(season) } }, res);

    assert.equal(res.code, 200);
    assert.deepEqual(res.body.fixtures.map((match) => match.id), ["401900000"]);
    assert.equal(requestedDates.length, 30);
    assert.ok(requestedDates.includes(futureDateKey));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
