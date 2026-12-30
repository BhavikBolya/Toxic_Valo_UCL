export type UclTeam = {
  id: number;
  name: string;
  code: string;
  country: string;
  logo: string;
};

export type GoalScorer = {
  name: string;
  team: string;
  goals: number;
};

export type FixtureScorers = {
  scorers: GoalScorer[];
  extraTimeGoals: { home: number; away: number };
  regulationScoreAvailable: boolean;
};

export type SquadPlayer = {
  id: string;
  name: string;
  position: string;
  positionCode: string;
  jersey: string;
};

export type SquadPositionGroup = "Goalkeeper" | "Defender" | "Midfielder" | "Forward" | "Other";

export type UclMatch = {
  id: string;
  fixtureId: number;
  home: string;
  away: string;
  date: string;
  stage: string;
  status: "upcoming" | "live" | "finished" | "postponed";
  homeScore: number | null;
  awayScore: number | null;
  wentToExtraTime: boolean;
};

export type UclStanding = {
  rank: number;
  team: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  description: string;
};

export type UclData = {
  fixtures: UclMatch[];
  teams: UclTeam[];
  standings: UclStanding[];
  season: number;
  lastUpdated: number;
};

type FixturePayload = { fixtures: UclMatch[]; teams: UclTeam[] };
type StandingsPayload = { standings: UclStanding[] };
type SquadPayload = { players: SquadPlayer[] };
type EventsPayload = FixtureScorers;

const CACHE_PREFIX = "ucl-espn-v3:";
const FIXTURES_TTL = 30 * 60 * 1000;
const STANDINGS_TTL = 6 * 60 * 60 * 1000;
const TEAMS_TTL = 24 * 60 * 60 * 1000;
const SQUAD_TTL = 24 * 60 * 60 * 1000;
const EVENTS_TTL = 30 * 24 * 60 * 60 * 1000;

function cacheGet<T>(key: string): { savedAt: number; value: T } | null {
  try {
    const stored = localStorage.getItem(CACHE_PREFIX + key);
    return stored ? JSON.parse(stored) as { savedAt: number; value: T } : null;
  } catch {
    return null;
  }
}

function cacheSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // Browser caching is an optional fallback.
  }
}

async function fetchResource<T>(params: string, ttl: number, force = false): Promise<{ value: T; fetchedAt: number }> {
  const cached = cacheGet<T>(params);
  if (!force && cached && Date.now() - cached.savedAt < ttl) {
    return { value: cached.value, fetchedAt: cached.savedAt };
  }

  try {
    const response = await fetch(`/api/espn?${params}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `Live UCL data request failed (${response.status}).`);
    cacheSet(params, payload);
    return { value: payload as T, fetchedAt: Date.now() };
  } catch (error) {
    if (cached) return { value: cached.value, fetchedAt: cached.savedAt };
    throw error;
  }
}

export async function fetchUclData(season: number, force = false): Promise<UclData> {
  const [fixturePayload, standingsPayload, teamPayload] = await Promise.all([
    fetchResource<FixturePayload>(`resource=fixtures&season=${season}&discovery=30`, FIXTURES_TTL, force),
    fetchResource<StandingsPayload>(`resource=standings&season=${season}`, STANDINGS_TTL, force),
    fetchResource<{ teams: UclTeam[] }>(`resource=teams&season=${season}`, TEAMS_TTL, force),
  ]);

  const teamMap = new Map<string, UclTeam>();
  for (const team of [...fixturePayload.value.teams, ...teamPayload.value.teams]) {
    teamMap.set(String(team.id), team);
  }
  return {
    fixtures: fixturePayload.value.fixtures,
    teams: [...teamMap.values()],
    standings: standingsPayload.value.standings,
    season,
    lastUpdated: fixturePayload.fetchedAt,
  };
}

const SQUAD_POSITION_ORDER: SquadPositionGroup[] = [
  "Goalkeeper",
  "Defender",
  "Midfielder",
  "Forward",
  "Other",
];

function squadPositionGroup(player: SquadPlayer): SquadPositionGroup {
  const position = player.position.toLowerCase();
  const abbreviation = player.positionCode.toUpperCase();
  if (position.includes("goalkeeper") || abbreviation === "G") return "Goalkeeper";
  if (position.includes("defender") || position.includes("back") || abbreviation === "D") return "Defender";
  if (position.includes("midfield") || abbreviation === "M") return "Midfielder";
  if (position.includes("forward") || position.includes("striker") || abbreviation === "F") return "Forward";
  return "Other";
}

export function groupSquadPlayers(
  players: SquadPlayer[],
): Array<{ position: SquadPositionGroup; players: SquadPlayer[] }> {
  const groups = new Map<SquadPositionGroup, SquadPlayer[]>(
    SQUAD_POSITION_ORDER.map((position) => [position, []]),
  );
  for (const player of players) {
    groups.get(squadPositionGroup(player))?.push(player);
  }
  return SQUAD_POSITION_ORDER.flatMap((position) => {
    const members = groups.get(position) || [];
    return members.length ? [{ position, players: members }] : [];
  });
}

export async function fetchTeamSquad(teamId: number): Promise<SquadPlayer[]> {
  const payload = await fetchResource<SquadPayload>(`resource=squad-v2&team=${teamId}`, SQUAD_TTL);
  return payload.value.players;
}

export async function fetchFixtureScorers(fixtureId: number): Promise<FixtureScorers> {
  const payload = await fetchResource<EventsPayload>(`resource=events&fixture=${fixtureId}&schema=2`, EVENTS_TTL);
  return payload.value;
}

export function currentUclSeason(): number {
  const now = new Date();
  return now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}
