import { USERS } from "./users.js";
import type { GoalScorer } from "./football.js";

export type Prediction = {
  winner: string;
  hs: number;
  as: number;
  scorers: GoalScorer[];
  season: number;
  user: string;
  matchId: string;
  home: string;
  away: string;
};

export type Predictions = Record<string, Prediction>;

export function predictionKey(matchId: string, user: string): string {
  return `${matchId}_${user}`;
}

export function predictionDocumentId(matchId: string, user: string): string {
  return predictionKey(matchId, user);
}

export function scorerTotalsMatchTeamScores(
  prediction: Pick<Prediction, "hs" | "as" | "home" | "away" | "scorers">,
): boolean {
  const homeGoals = prediction.scorers
    .filter((scorer) => scorer.team === prediction.home)
    .reduce((sum, scorer) => sum + scorer.goals, 0);
  const awayGoals = prediction.scorers
    .filter((scorer) => scorer.team === prediction.away)
    .reduce((sum, scorer) => sum + scorer.goals, 0);
  return homeGoals === prediction.hs && awayGoals === prediction.as;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validatePredictionRecord(
  key: string,
  value: unknown,
  expectedUser?: string,
): Prediction {
  if (!isRecord(value) || !Array.isArray(value.scorers)) {
    throw new Error(`Prediction "${key}" has an invalid shape.`);
  }

  const { winner, hs, as, season, user, matchId, home, away } = value;
  const scorers: GoalScorer[] = value.scorers.map((scorer) => {
    if (
      !isRecord(scorer) ||
      typeof scorer.name !== "string" ||
      typeof scorer.team !== "string" ||
      typeof scorer.goals !== "number" ||
      !Number.isInteger(scorer.goals) ||
      scorer.goals < 1
    ) {
      throw new Error(`Prediction "${key}" contains an invalid goalscorer.`);
    }
    return { name: scorer.name, team: scorer.team, goals: scorer.goals };
  });

  if (
    typeof winner !== "string" ||
    typeof hs !== "number" ||
    !Number.isInteger(hs) ||
    hs < 0 ||
    hs > 100 ||
    typeof as !== "number" ||
    !Number.isInteger(as) ||
    as < 0 ||
    as > 100 ||
    typeof season !== "number" ||
    !Number.isInteger(season) ||
    season < 2000 ||
    typeof user !== "string" ||
    !USERS.includes(user) ||
    (expectedUser !== undefined && user !== expectedUser) ||
    typeof matchId !== "string" ||
    matchId.length === 0 ||
    typeof home !== "string" ||
    typeof away !== "string" ||
    key !== predictionKey(matchId, user)
  ) {
    throw new Error(`Prediction "${key}" contains invalid values.`);
  }

  const expectedWinner = hs > as ? home : hs < as ? away : "draw";
  if (winner !== expectedWinner || scorers.reduce((sum, scorer) => sum + scorer.goals, 0) !== hs + as) {
    throw new Error(`Prediction "${key}" does not match its stored score.`);
  }

  return { winner, hs, as, scorers, season, user, matchId, home, away };
}

export function availablePredictionSeasons(predictions: Predictions, activeSeason: number): number[] {
  const seasons = new Set<number>([activeSeason]);
  for (const prediction of Object.values(predictions)) {
    if (prediction.season <= activeSeason) seasons.add(prediction.season);
  }
  return [...seasons].sort((left, right) => right - left);
}

export function mapPredictionDocuments(
  documents: Array<{ id: string; data: unknown }>,
): Predictions {
  const predictions: Predictions = {};
  for (const document of documents) {
    const prediction = validatePredictionRecord(document.id, document.data);
    if (predictions[document.id]) throw new Error(`Duplicate prediction document "${document.id}".`);
    predictions[document.id] = prediction;
  }
  return predictions;
}
