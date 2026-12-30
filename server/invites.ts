import { createHash, timingSafeEqual } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { USERS } from "../src/users.js";
import { getAdminFirestore } from "./firebaseAdmin.js";

export class InviteCodeUsedError extends Error {}

function memberCodes(): Record<string, string> {
  const raw = process.env.UCL_MEMBER_CODES;
  if (!raw) throw new Error("Missing UCL_MEMBER_CODES in Vercel environment variables.");

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("UCL_MEMBER_CODES must be valid JSON mapping each member name to a code.");
  }

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("UCL_MEMBER_CODES must be a JSON object.");
  }

  const codes: Record<string, string> = {};
  const seenCodes = new Set<string>();
  for (const name of USERS) {
    const code = (value as Record<string, unknown>)[name];
    if (typeof code !== "string" || code.trim().length === 0 || code.length > 128) {
      throw new Error(`UCL_MEMBER_CODES must include a non-empty code for ${name}.`);
    }
    const hash = createHash("sha256").update(code.trim()).digest("hex");
    if (seenCodes.has(hash)) throw new Error("Each member must have a different invite code.");
    seenCodes.add(hash);
    codes[name] = code.trim();
  }
  return codes;
}

function codeHash(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

function codeMatches(provided: string, configured: string): boolean {
  const providedHash = Buffer.from(codeHash(provided), "hex");
  const configuredHash = Buffer.from(codeHash(configured), "hex");
  return timingSafeEqual(providedHash, configuredHash);
}

export async function redeemInviteCode(name: string, code: string): Promise<void> {
  const codes = memberCodes();
  const configured = codes[name];
  if (!configured || !codeMatches(code, configured)) {
    throw new Error("Invalid name or invite code.");
  }

  const hash = codeHash(configured);
  const redemption = getAdminFirestore().collection("ucl_invite_redemptions").doc(hash);
  await getAdminFirestore().runTransaction(async (transaction) => {
    const existing = await transaction.get(redemption);
    if (existing.exists) throw new InviteCodeUsedError("This invite code has already been used.");
    transaction.create(redemption, {
      name,
      redeemedAt: FieldValue.serverTimestamp(),
    });
  });
}
