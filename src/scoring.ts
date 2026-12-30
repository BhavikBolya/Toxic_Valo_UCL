import type { FixtureScorers, GoalScorer, UclMatch } from "./football";

export type ScoringPrediction = {
  winner: string;
  hs: string | number;
  as: string | number;
  scorers?: GoalScorer[];
};

export function actualResult(match: Pick<UclMatch, "home" | "away" | "homeScore" | "awayScore">): string {
  if (match.homeScore === null || match.awayScore === null) return "";
  if (match.homeScore > match.awayScore) return match.home;
  if (match.awayScore > match.homeScore) return match.away;
  return "draw";
}

export function calculatePoints(
  prediction: ScoringPrediction,
  match: UclMatch,
  actualEvents?: FixtureScorers,
): { points: number; slam: boolean } | null {
  if (match.status !== "finished" || match.homeScore === null || match.awayScore === null) return null;

  const predictedHome = Number(prediction.hs);
  const predictedAway = Number(prediction.as);
  const highScorePrediction =
    (predictedHome > 3 || predictedAway > 3) && predictedHome + predictedAway >= 5;
  if ((match.wentToExtraTime || highScorePrediction) && !actualEvents) return null;
  if (match.wentToExtraTime && !actualEvents?.regulationScoreAvailable) return null;
  const predictedScorers = prediction.scorers || [];

  const regulationHomeScore = match.homeScore - (match.wentToExtraTime ? actualEvents?.extraTimeGoals.home || 0 : 0);
  const regulationAwayScore = match.awayScore - (match.wentToExtraTime ? actualEvents?.extraTimeGoals.away || 0 : 0);
  if (regulationHomeScore < 0 || regulationAwayScore < 0) return null;
  const regulationMatch = { ...match, homeScore: regulationHomeScore, awayScore: regulationAwayScore };
  const result = actualResult(regulationMatch);
  let points = prediction.winner === result ? 1 : 0;
  const exact = predictedHome === regulationHomeScore && predictedAway === regulationAwayScore;
  if (exact) points += 2;

  let scorerPoints = 0;
  let correctScorerCount = 0;
  const used = new Set<number>();
  for (const predicted of predictedScorers) {
    const index = (actualEvents?.scorers || []).findIndex((actual, i) =>
      !used.has(i) &&
      actual.team === predicted.team &&
      actual.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() ===
        predicted.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    );
    if (index >= 0) {
      scorerPoints += 1;
      correctScorerCount += 1;
      used.add(index);
    } else if (highScorePrediction) {
      scorerPoints -= 1;
    }
  }

  points += scorerPoints;
  const slam =
    exact &&
    prediction.winner === result &&
    predictedScorers.length > 0 &&
    correctScorerCount === predictedScorers.length;
  if (slam) points *= 2;
  return { points, slam };
}
