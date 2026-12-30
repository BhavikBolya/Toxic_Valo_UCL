const ESPN_UCL_SUMMARY = "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/summary";

export type UclFixtureTiming = {
  kickoffAt: number;
  season: number;
  home: string;
  away: string;
  status: string;
  state: string;
};

export function currentUclSeason(now: Date = new Date()): number {
  const calendarYear = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? calendarYear : calendarYear - 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseUclFixtureSummary(payload: unknown, expectedFixtureId: number): UclFixtureTiming {
  if (!isRecord(payload) || !isRecord(payload.header) || String(payload.header.id) !== String(expectedFixtureId)) {
    throw new Error("ESPN returned a different match than the requested UCL fixture.");
  }
  const competition = Array.isArray(payload.header.competitions) ? payload.header.competitions[0] : null;
  if (!isRecord(competition) || typeof competition.date !== "string") {
    throw new Error("ESPN did not provide a kickoff time for this UCL fixture.");
  }
  const kickoffAt = Date.parse(competition.date);
  if (!Number.isFinite(kickoffAt)) throw new Error("ESPN returned an invalid kickoff time.");
  const season = isRecord(payload.header.season) ? Number(payload.header.season.year) : Number.NaN;
  if (!Number.isInteger(season) || season < 2000) throw new Error("ESPN did not provide a valid UCL season.");

  const competitors = Array.isArray(competition.competitors) ? competition.competitors : [];
  const home = competitors.find((competitor) => isRecord(competitor) && competitor.homeAway === "home");
  const away = competitors.find((competitor) => isRecord(competitor) && competitor.homeAway === "away");
  if (!isRecord(home) || !isRecord(home.team) || !isRecord(away) || !isRecord(away.team)) {
    throw new Error("ESPN did not provide both teams for this UCL fixture.");
  }
  const homeId = String(home.team.id ?? "");
  const awayId = String(away.team.id ?? "");
  if (!homeId || !awayId || homeId === awayId) throw new Error("ESPN returned invalid teams for this UCL fixture.");

  const status = isRecord(competition.status) ? competition.status : {};
  const statusType = isRecord(status.type) ? status.type : {};
  return {
    kickoffAt,
    season,
    home: homeId,
    away: awayId,
    status: typeof statusType.name === "string" ? statusType.name : "",
    state: typeof statusType.state === "string" ? statusType.state : "",
  };
}

export function isBeforeKickoff(kickoffAt: number, submittedAt: number): boolean {
  return Number.isFinite(kickoffAt) && Number.isFinite(submittedAt) && submittedAt < kickoffAt;
}

export async function fetchUclFixtureTiming(fixtureId: number): Promise<UclFixtureTiming> {
  if (!Number.isSafeInteger(fixtureId) || fixtureId <= 0) {
    throw new Error("A valid UCL fixture ID is required.");
  }
  const response = await fetch(`${ESPN_UCL_SUMMARY}?event=${fixtureId}`, {
    headers: { "User-Agent": "ucl-predictor/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`ESPN match verification failed (${response.status}).`);
  return parseUclFixtureSummary(await response.json(), fixtureId);
}
