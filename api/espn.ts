import { currentUclSeason } from "../server/fixture.js";

const ESPN_SITE = "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions";
const ESPN_V2 = "https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions";
const SCOREBOARD_DISCOVERY_DAYS = 30;

type Request = {
  method?: string;
  query?: {
    resource?: string;
    season?: string;
    team?: string;
    fixture?: string;
  };
};

type Response = {
  setHeader(name: string, value: string): void;
  status(code: number): Response;
  json(body: unknown): Response;
};

function validSeason(value: unknown): value is number {
  const season = Number(value);
  return Number.isInteger(season) && season >= 2000 && season <= currentUclSeason();
}

function teamShape(team: any) {
  return {
    id: Number(team.id),
    name: team.displayName || team.name || team.location,
    code: team.abbreviation || team.shortDisplayName || team.displayName,
    country: "",
    logo: team.logo || team.logos?.[0]?.href || "",
  };
}

function scoreValue(score: any): number | null {
  if (typeof score === "number") return score;
  if (typeof score === "string" && score !== "") return Number.isNaN(Number(score)) ? null : Number(score);
  if (typeof score?.value === "number") return score.value;
  if (typeof score?.displayValue === "string" && score.displayValue !== "") {
    const parsed = Number(score.displayValue);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

async function fetchJson(url: string) {
  const response = await fetch(url, { headers: { "User-Agent": "ucl-predictor/1.0" } });
  if (!response.ok) throw new Error(`ESPN data request failed (${response.status}).`);
  return response.json();
}

async function loadTeams(season: number) {
  const payload = await fetchJson(`${ESPN_SITE}/teams?season=${season}`);
  const groups = payload.sports?.[0]?.leagues?.[0]?.teams || [];
  return groups.map((entry: any) => teamShape(entry.team));
}

async function loadFixtures(season: number) {
  const teams = await loadTeams(season);
  const teamMap = new Map<number, any>(teams.map((team: any) => [team.id, team]));
  const schedules = await Promise.all(
    teams.map(async (team: any) => {
      try {
        const payload = await fetchJson(`${ESPN_SITE}/teams/${team.id}/schedule?season=${season}`);
        return payload.events || [];
      } catch {
        return [];
      }
    }),
  );

  const eventMap = new Map<number, any>();
  const parseEvent = (event: any) => {
    if (Number(event.season?.year) !== season) return null;
    const competition = event.competitions?.[0];
    const competitors = competition?.competitors || [];
    const home = competitors.find((competitor: any) => competitor.homeAway === "home");
    const away = competitors.find((competitor: any) => competitor.homeAway === "away");
    if (!home?.team?.id || !away?.team?.id) return null;

    const homeTeam = teamShape(home.team);
    const awayTeam = teamShape(away.team);
    teamMap.set(homeTeam.id, homeTeam);
    teamMap.set(awayTeam.id, awayTeam);

    const statusName = competition?.status?.type?.name || event.status?.type?.name || "STATUS_SCHEDULED";
    const state = competition?.status?.type?.state || event.status?.type?.state;
    const statusPeriod = Number(competition?.status?.period ?? event.status?.period ?? 0);
    const wentToExtraTime = statusPeriod > 2 || /AET|FINAL_PEN|EXTRA_TIME|PENALT/i.test(statusName);
    let status = "upcoming";
    if (["STATUS_FULL_TIME", "STATUS_FINAL", "STATUS_ENDED"].includes(statusName) || state === "post") status = "finished";
    else if (["STATUS_IN_PROGRESS", "STATUS_HALFTIME", "STATUS_FIRST_HALF", "STATUS_SECOND_HALF", "STATUS_EXTRA_TIME", "STATUS_PENALTIES"].includes(statusName) || state === "in") status = "live";
    else if (["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_SUSPENDED"].includes(statusName)) status = "postponed";

    const homeScore = status === "upcoming" ? null : scoreValue(home?.score);
    const awayScore = status === "upcoming" ? null : scoreValue(away?.score);

    return {
      id: String(event.id),
      fixtureId: Number(event.id),
      home: String(homeTeam.id),
      away: String(awayTeam.id),
      date: competition?.date || event.date,
      stage: competition?.altGameNote || event.seasonType?.name || event.competition?.name || "UEFA Champions League",
      status,
      homeScore,
      awayScore,
      wentToExtraTime,
    };
  };

  for (const events of schedules) {
    for (const event of events) {
      const fixture = parseEvent(event);
      if (fixture) eventMap.set(Number(event.id), fixture);
    }
  }

  if (season === currentUclSeason()) {
    const discoveryDates = new Set<string>();
    for (let offset = 0; offset < SCOREBOARD_DISCOVERY_DAYS; offset += 1) {
      const date = new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
      discoveryDates.add(date.toISOString().slice(0, 10).replace(/-/g, ""));
    }

    await Promise.all([...discoveryDates].map(async (date) => {
      try {
        const payload = await fetchJson(`${ESPN_SITE}/scoreboard?dates=${date}`);
        for (const event of payload.events || []) {
          const fixture = parseEvent(event);
          if (fixture) eventMap.set(Number(event.id), fixture);
        }
      } catch {
        // One unavailable matchday must not discard the fixtures already found.
      }
    }));
  }

  const fixtures = [...eventMap.values()].sort((a: any, b: any) => (a.date || "").localeCompare(b.date || ""));

  return { fixtures, teams: [...teamMap.values()] };
}

function standingRows(payload: any) {
  const children = payload.children || [];
  const entries: any[] = [];
  for (const child of children) {
    for (const entry of child.standings?.entries || []) entries.push(entry);
  }
  return entries.map((entry: any) => {
    const stats = new Map<string, number>(
      (entry.stats || []).map((stat: any) => [stat.name, Number(stat.value ?? 0)])
    );
    return {
      rank: stats.get("rank") || entries.indexOf(entry) + 1,
      team: String(entry.team.id),
      played: stats.get("gamesPlayed") || 0,
      wins: stats.get("wins") || 0,
      draws: stats.get("ties") || 0,
      losses: stats.get("losses") || 0,
      goalsFor: stats.get("pointsFor") || 0,
      goalsAgainst: stats.get("pointsAgainst") || 0,
      goalDifference: stats.get("pointDifferential") || 0,
      points: stats.get("points") || 0,
      description: entry.note?.description || "",
    };
  }).sort((a, b) => a.rank - b.rank);
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const resource = req.query?.resource;
  const cacheByResource: Record<string, number> = {
    fixtures: 1800,
    standings: 21600,
    teams: 86400,
    squad: 86400,
    "squad-v2": 86400,
    events: 2592000,
  };
  if (!resource || !(resource in cacheByResource)) {
    return res.status(400).json({ error: "Unsupported football data resource." });
  }

  try {
    if (resource === "fixtures" || resource === "standings" || resource === "teams") {
      if (!validSeason(req.query?.season)) return res.status(400).json({ error: "Invalid UCL season." });
    }

    res.setHeader("Cache-Control", `public, s-maxage=${cacheByResource[resource]}, stale-while-revalidate=${cacheByResource[resource] * 2}`);

    if (resource === "fixtures") {
      const season = Number(req.query?.season);
      return res.status(200).json(await loadFixtures(season));
    }
    if (resource === "teams") {
      const season = Number(req.query?.season);
      return res.status(200).json({ teams: await loadTeams(season) });
    }
    if (resource === "standings") {
      const season = Number(req.query?.season);
      const payload = await fetchJson(`${ESPN_V2}/standings?season=${season}`);
      return res.status(200).json({ standings: standingRows(payload) });
    }
    if (resource === "squad" || resource === "squad-v2") {
      const team = Number(req.query?.team);
      if (!Number.isSafeInteger(team) || team <= 0) return res.status(400).json({ error: "A valid team ID is required." });
      const payload = await fetchJson(`${ESPN_SITE}/teams/${team}/roster`);
      const players = (payload.athletes || [])
        .map((athlete: any) => ({
          id: String(athlete.id || ""),
          name: athlete.displayName || athlete.fullName || "",
          position: athlete.position?.displayName || athlete.position?.name || "Other",
          positionCode: athlete.position?.abbreviation || "",
          jersey: athlete.jersey == null ? "" : String(athlete.jersey),
        }))
        .filter((player: any) => player.id && player.name);
      return res.status(200).json({ players });
    }
    const fixture = Number(req.query?.fixture);
    if (!Number.isSafeInteger(fixture) || fixture <= 0) return res.status(400).json({ error: "A valid fixture ID is required." });
    const payload = await fetchJson(`${ESPN_SITE}/summary?event=${fixture}`);
    const competition = payload.header?.competitions?.[0];
    const competitors = competition?.competitors || [];
    const homeTeamId = String(competitors.find((competitor: any) => competitor.homeAway === "home")?.team?.id || "");
    const awayTeamId = String(competitors.find((competitor: any) => competitor.homeAway === "away")?.team?.id || "");
    const statusName = competition?.status?.type?.name || "";
    const statusPeriod = Number(competition?.status?.period ?? 0);
    const wentToExtraTime = statusPeriod > 2 || /AET|FINAL_PEN|EXTRA_TIME|PENALT/i.test(statusName);
    const scorers: Array<{ name: string; team: string; goals: number }> = [];
    const extraTimeGoals = { home: 0, away: 0 };
    let regulationScoreAvailable = true;
    for (const event of payload.keyEvents || []) {
      if (!event.scoringPlay) continue;
      const period = Number(event.period?.number ?? event.period);
      const hasPeriod = Number.isFinite(period) && period >= 1;
      if (!hasPeriod) {
        if (wentToExtraTime) regulationScoreAvailable = false;
      }
      if (hasPeriod && period > 4) continue;
      const team = event.team?.id ? String(event.team.id) : "";
      if (hasPeriod && period > 2 && wentToExtraTime) {
        if (team === homeTeamId) extraTimeGoals.home += 1;
        else if (team === awayTeamId) extraTimeGoals.away += 1;
        else regulationScoreAvailable = false;
      }
      const participant = event.participants?.find((item: any) => item.athlete?.displayName);
      const name = participant?.athlete?.displayName;
      if (!name || !team) continue;
      const existing = scorers.find((scorer) => scorer.name === name && scorer.team === team);
      if (existing) existing.goals += 1;
      else scorers.push({ name, team, goals: 1 });
    }
    return res.status(200).json({ scorers, extraTimeGoals, regulationScoreAvailable });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown ESPN data error";
    return res.status(502).json({ error: `ESPN UCL data is unavailable: ${message}` });
  }
}
