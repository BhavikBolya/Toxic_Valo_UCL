import { collection, doc, getDocs, setDoc, type Firestore } from "firebase/firestore";
import { USERS } from "./users.ts";
import type { GoalScorer } from "./football.ts";

export type Prediction = {
  winner: string;
  hs: number;
  as: number;
  scorers: GoalScorer[];
  user: string;
  matchId: string;
  home: string;
  away: string;
};

export type Predictions = Record<string, Prediction>;

export function predictionKey(matchId: string, user: string): string {
  return `${matchId}_${user}`;
}

export function predictionDocumentId(matchId: string, uid: string): string {
  return `${matchId}_${uid}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePrediction(id: string, value: unknown): Prediction {
  if (!isRecord(value) || !Array.isArray(value.scorers)) {
    throw new Error(`Prediction document "${id}" has an invalid shape.`);
  }

  const { ownerUid, user, matchId, home, away, winner, hs, as } = value;
  const scorers: GoalScorer[] = value.scorers.map((scorer) => {
    if (
      !isRecord(scorer) ||
      typeof scorer.name !== "string" ||
      typeof scorer.team !== "string" ||
      typeof scorer.goals !== "number" ||
      !Number.isInteger(scorer.goals) ||
      scorer.goals < 1
    ) {
      throw new Error(`Prediction document "${id}" contains an invalid goalscorer.`);
    }
    return { name: scorer.name, team: scorer.team, goals: scorer.goals };
  });
  if (
    typeof ownerUid !== "string" ||
    typeof user !== "string" ||
    !USERS.includes(user) ||
    typeof matchId !== "string" ||
    typeof home !== "string" ||
    typeof away !== "string" ||
    typeof winner !== "string" ||
    typeof hs !== "number" ||
    !Number.isInteger(hs) ||
    hs < 0 ||
    typeof as !== "number" ||
    !Number.isInteger(as) ||
    as < 0 ||
    id !== predictionDocumentId(matchId, ownerUid)
  ) {
    throw new Error(`Prediction document "${id}" contains invalid values.`);
  }
  const expectedWinner = hs > as ? home : hs < as ? away : "draw";
  if (winner !== expectedWinner || scorers.reduce((sum, scorer) => sum + scorer.goals, 0) !== hs + as) {
    throw new Error(`Prediction document "${id}" does not match its stored score.`);
  }

  return {
    user,
    matchId,
    home,
    away,
    winner,
    hs,
    as,
    scorers,
  };
}

export function mapPredictionDocuments(
  documents: Array<{ id: string; data: unknown }>,
): Predictions {
  const predictions: Predictions = {};
  for (const document of documents) {
    const prediction = parsePrediction(document.id, document.data);
    const key = predictionKey(prediction.matchId, prediction.user);
    if (predictions[key]) throw new Error(`Multiple prediction documents exist for ${key}.`);
    predictions[key] = prediction;
  }
  return predictions;
}

export async function loadPredictions(db: Firestore): Promise<Predictions> {
  const snapshot = await getDocs(collection(db, "ucl_predictions"));
  return mapPredictionDocuments(snapshot.docs.map((document) => ({
    id: document.id,
    data: document.data(),
  })));
}

export async function createPrediction(
  db: Firestore,
  uid: string,
  user: string,
  prediction: Prediction,
): Promise<void> {
  if (!USERS.includes(user) || prediction.user !== user) {
    throw new Error("The prediction user does not match the approved account.");
  }

  await setDoc(doc(db, "ucl_predictions", predictionDocumentId(prediction.matchId, uid)), {
    ...prediction,
    ownerUid: uid,
  });
}
