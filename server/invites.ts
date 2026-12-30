import { createHash, timingSafeEqual } from "node:crypto";
import { USERS } from "../src/users.js";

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
    if (seenCodes.has(hash)) throw new Error("Each member must have a different friend code.");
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

export function verifyMemberCode(name: string, code: string): void {
  const codes = memberCodes();
  const configured = codes[name];
  if (!configured || !codeMatches(code.trim(), configured)) {
    throw new Error("Invalid name or friend code.");
  }
}
