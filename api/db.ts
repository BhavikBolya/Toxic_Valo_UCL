import {
  mapPredictionDocuments,
  predictionDocumentId,
  scorerTotalsMatchTeamScores,
  validatePredictionRecord,
  type Prediction,
} from "../src/predictions.js";
import { USERS } from "../src/users.js";
import { getAdminFirestore } from "../server/firebaseAdmin.js";
import { currentUclSeason, fetchUclFixtureTiming, isBeforeKickoff } from "../server/fixture.js";
import type { ApiRequest, ApiResponse } from "../server/http.js";
import { isSameOrigin } from "../server/http.js";
import { createSession, requestIsSecure, sessionName, setSessionCookie } from "../server/session.js";

type DbBody = {
  action?: unknown;
  key?: unknown;
  value?: unknown;
};

type StoredPredictionDocument = {
  id: string;
  data: unknown;
  updateSeason: (season: number) => Promise<unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function mapStoredPredictionDocuments(documents: StoredPredictionDocument[]) {
  const activeSeason = currentUclSeason();
  const updates: Array<Promise<unknown>> = [];
  const normalized = documents.map((document) => {
    if (!isRecord(document.data) || document.data.season !== undefined) {
      return { id: document.id, data: document.data };
    }
    updates.push(document.updateSeason(activeSeason));
    return { id: document.id, data: { ...document.data, season: activeSeason } };
  });
  const predictions = mapPredictionDocuments(normalized);
  await Promise.all(updates);
  return predictions;
}

function samePrediction(left: Prediction, right: Prediction): boolean {
  return left.winner === right.winner &&
    left.hs === right.hs &&
    left.as === right.as &&
    left.season === right.season &&
    left.user === right.user &&
    left.matchId === right.matchId &&
    left.home === right.home &&
    left.away === right.away &&
    JSON.stringify(left.scorers) === JSON.stringify(right.scorers);
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const requestReceivedAt = Date.now();
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (req.method === "POST" && !isSameOrigin(req)) {
    return res.status(403).json({ error: "Cross-origin request rejected." });
  }

  let name: string | null;
  try {
    name = sessionName(req);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Session configuration failed.";
    return res.status(503).json({ error: message });
  }
  if (!name) return res.status(401).json({ error: "Sign in with your friend code first." });
  try {
    setSessionCookie(res, createSession(name), requestIsSecure(req));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Session configuration failed.";
    return res.status(503).json({ error: message });
  }

  const body = isRecord(req.body) ? req.body as DbBody : {};
  const key = req.method === "GET" ? req.query?.key : body.key;
  if (key !== "ucl_preds") {
    return res.status(400).json({ error: "Invalid key. Use ucl_preds." });
  }
  const matchId = req.method === "GET" ? req.query?.matchId : undefined;
  if (
    req.method === "GET" &&
    matchId !== undefined &&
    (typeof matchId !== "string" || matchId.length === 0 || matchId.length > 128)
  ) {
    return res.status(400).json({ error: "Invalid match ID." });
  }

  try {
    const predictionsCollection = getAdminFirestore().collection("ucl_predictions");

    if (req.method === "GET") {
      const snapshot = typeof matchId === "string"
        ? await predictionsCollection.where("matchId", "==", matchId).limit(USERS.length).get()
        : await predictionsCollection.get();
      const predictions = await mapStoredPredictionDocuments(snapshot.docs.map((document) => ({
        id: document.id,
        data: document.data(),
        updateSeason: (season) => document.ref.update({ season }),
      })));
      return res.status(200).json({ key, value: JSON.stringify(predictions) });
    }

    if (body.action !== "set" || typeof body.value !== "string" || body.value.length > 900000) {
      return res.status(400).json({ error: "Invalid prediction payload." });
    }

    let submitted: unknown;
    try {
      submitted = JSON.parse(body.value);
    } catch {
      return res.status(400).json({ error: "Prediction data is not valid JSON." });
    }
    if (!isRecord(submitted)) return res.status(400).json({ error: "Prediction data must be an object." });

    const ownPredictions: Prediction[] = [];
    for (const [predictionId, value] of Object.entries(submitted)) {
      if (!isRecord(value) || value.user !== name) continue;
      try {
        ownPredictions.push(validatePredictionRecord(predictionId, value, name));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid prediction.";
        return res.status(400).json({ error: message });
      }
    }
    if (ownPredictions.length === 0) {
      return res.status(400).json({ error: "No prediction for this signed-in name was submitted." });
    }

    const snapshot = await predictionsCollection.get();
    const existing = await mapStoredPredictionDocuments(snapshot.docs.map((document) => ({
      id: document.id,
      data: document.data(),
      updateSeason: (season) => document.ref.update({ season }),
    })));
    const newPredictions: Prediction[] = [];
    for (const prediction of ownPredictions) {
      const current = existing[predictionDocumentId(prediction.matchId, name)];
      if (!current) {
        if (!scorerTotalsMatchTeamScores(prediction)) {
          return res.status(400).json({ error: "Goalscorer picks must match each team's predicted score." });
        }
        newPredictions.push(prediction);
      } else if (!samePrediction(current, prediction)) {
        return res.status(409).json({ error: "Predictions are locked after submission." });
      }
    }
    if (newPredictions.length !== 1) {
      return res.status(400).json({ error: "Submit exactly one new prediction at a time." });
    }

    const prediction = newPredictions[0];
    const fixtureId = Number(prediction.matchId);
    if (!Number.isSafeInteger(fixtureId) || fixtureId <= 0 || String(fixtureId) !== prediction.matchId) {
      return res.status(400).json({ error: "Prediction does not reference a valid UCL fixture." });
    }

    let fixture;
    try {
      fixture = await fetchUclFixtureTiming(fixtureId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown ESPN verification error.";
      return res.status(503).json({ error: `Could not verify the UCL kickoff time; no prediction was saved. ${detail}` });
    }
    if (
      fixture.season !== prediction.season ||
      fixture.home !== prediction.home ||
      fixture.away !== prediction.away
    ) {
      return res.status(400).json({ error: "Prediction season or teams do not match the official UCL fixture." });
    }
    if (
      fixture.state !== "pre" ||
      ["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_SUSPENDED"].includes(fixture.status)
    ) {
      return res.status(409).json({ error: "Predictions are closed because this match has started or is no longer scheduled." });
    }
    if (!isBeforeKickoff(fixture.kickoffAt, requestReceivedAt)) {
      return res.status(409).json({ error: "Prediction deadline passed. Submissions close at kickoff." });
    }

    try {
      await predictionsCollection.doc(predictionDocumentId(prediction.matchId, name)).create(prediction);
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
      if (code === 6 || code === "already-exists") {
        return res.status(409).json({ error: "This prediction was already submitted and is locked." });
      }
      throw error;
    }
    return res.status(200).json({ ok: true, key });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Firestore request failed.";
    return res.status(502).json({ error: message });
  }
}
