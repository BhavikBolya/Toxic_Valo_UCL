import type { GoalScorer, UclMatch } from "./football";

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
  actualScorers: GoalScorer[] = [],
): { points: number; slam: boolean } | null {
  if (match.status !== "finished" || match.homeScore === null || match.awayScore === null) return null;

  const predictedHome = Number(prediction.hs);
  const predictedAway = Number(prediction.as);
  const result = actualResult(match);
  let points = prediction.winner === result ? 1 : 0;
  const exact = predictedHome === match.homeScore && predictedAway === match.awayScore;
  if (exact) points += 2;

  let scorerPoints = 0;
  const used = new Set<number>();
  for (const predicted of prediction.scorers || []) {
    const index = actualScorers.findIndex((actual, i) =>
      !used.has(i) &&
      actual.team === predicted.team &&
      actual.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() ===
        predicted.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    );
    if (index >= 0) {
      scorerPoints += 1;
      used.add(index);
    }
  }

  points += scorerPoints;
  const slam = exact && prediction.winner === result && scorerPoints > 0;
  if (slam) points *= 2;
  return { points, slam };
}
