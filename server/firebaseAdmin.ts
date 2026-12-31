import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

type FirebaseServiceAccountJson = {
  project_id?: unknown;
  client_email?: unknown;
  private_key?: unknown;
};

let database: Firestore | undefined;
let testDatabase: Firestore | undefined;

/** Test-only override for `getAdminFirestore`. Production behavior is unchanged unless called. */
export function setFirestoreForTesting(database: Firestore | undefined): void {
  testDatabase = database;
}

export function getAdminFirestore(): Firestore {
  if (testDatabase !== undefined) return testDatabase;
  if (database) return database;

  const rawAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawAccount) {
    throw new Error("Missing FIREBASE_SERVICE_ACCOUNT_JSON in Vercel environment variables.");
  }

  let account: FirebaseServiceAccountJson;
  try {
    account = JSON.parse(rawAccount) as FirebaseServiceAccountJson;
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.");
  }

  if (
    typeof account.project_id !== "string" ||
    typeof account.client_email !== "string" ||
    typeof account.private_key !== "string"
  ) {
    throw new Error("Firebase service-account JSON is missing project_id, client_email, or private_key.");
  }

  const configuredProjectId = process.env.FIREBASE_PROJECT_ID;
  if (configuredProjectId && configuredProjectId !== account.project_id) {
    throw new Error("FIREBASE_PROJECT_ID does not match the service-account project.");
  }

  const existing = getApps().find((app) => app.name === "ucl-predictor-admin");
  const app: App = existing || initializeApp({
    credential: cert({
      projectId: account.project_id,
      clientEmail: account.client_email,
      privateKey: account.private_key.replace(/\\n/g, "\n"),
    }),
    projectId: account.project_id,
  }, "ucl-predictor-admin");

  database = getFirestore(app);
  return database;
}
