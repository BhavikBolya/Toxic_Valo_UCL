import { createHash } from "node:crypto";
import { getAdminFirestore } from "./firebaseAdmin.js";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 30;

export class LoginRateLimitError extends Error {}

export async function recordLoginAttempt(ipAddress: string): Promise<void> {
  const key = createHash("sha256").update(ipAddress).digest("hex");
  const reference = getAdminFirestore().collection("ucl_login_attempts").doc(key);
  const now = Date.now();

  await getAdminFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    const windowStartedAt = typeof data?.windowStartedAt === "number" ? data.windowStartedAt : 0;
    const attempts = typeof data?.attempts === "number" ? data.attempts : 0;

    if (now - windowStartedAt >= WINDOW_MS) {
      transaction.set(reference, { windowStartedAt: now, attempts: 1 });
      return;
    }
    if (attempts >= MAX_ATTEMPTS) {
      throw new LoginRateLimitError("Too many code attempts. Try again in 15 minutes.");
    }
    transaction.set(reference, { windowStartedAt, attempts: attempts + 1 });
  });
}
