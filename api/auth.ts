import { USERS } from "../src/users.js";
import {
  InviteCodeUsedError,
  redeemInviteCode,
} from "../server/invites.js";
import type { ApiRequest, ApiResponse } from "../server/http.js";
import { header, isSameOrigin } from "../server/http.js";
import { LoginRateLimitError, recordLoginAttempt } from "../server/rateLimit.js";
import {
  clearSessionCookie,
  createSession,
  requestIsSecure,
  sessionName,
  setSessionCookie,
} from "../server/session.js";

type AuthBody = {
  action?: unknown;
  name?: unknown;
  code?: unknown;
};

function isAuthBody(value: unknown): value is AuthBody {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clientIp(req: ApiRequest): string {
  const forwarded = header(req, "x-forwarded-for");
  const address = forwarded?.split(",")[0]?.trim();
  return address || header(req, "x-real-ip") || "unknown";
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    try {
      const name = sessionName(req);
      if (!name) return res.status(401).json({ error: "No active session." });
      return res.status(200).json({ name });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Session configuration failed.";
      return res.status(503).json({ error: message });
    }
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!isSameOrigin(req)) return res.status(403).json({ error: "Cross-origin request rejected." });
  if (!isAuthBody(req.body)) return res.status(400).json({ error: "Invalid request body." });

  if (req.body.action === "logout") {
    clearSessionCookie(res, requestIsSecure(req));
    return res.status(200).json({ ok: true });
  }
  if (req.body.action !== "login") {
    return res.status(400).json({ error: "Invalid action." });
  }
  if (
    typeof req.body.name !== "string" ||
    !USERS.includes(req.body.name) ||
    typeof req.body.code !== "string" ||
    req.body.code.trim().length === 0 ||
    req.body.code.length > 128
  ) {
    return res.status(401).json({ error: "Invalid name or invite code." });
  }

  try {
    const token = createSession(req.body.name);
    await recordLoginAttempt(clientIp(req));
    await redeemInviteCode(req.body.name, req.body.code.trim());
    setSessionCookie(res, token, requestIsSecure(req));
    return res.status(200).json({ name: req.body.name });
  } catch (error) {
    if (error instanceof LoginRateLimitError) {
      return res.status(429).json({ error: error.message });
    }
    if (error instanceof InviteCodeUsedError) {
      return res.status(409).json({ error: "That one-time code was already used. Ask the app admin for a replacement." });
    }
    if (error instanceof Error && error.message === "Invalid name or invite code.") {
      return res.status(401).json({ error: error.message });
    }
    const message = error instanceof Error ? error.message : "Invite-code sign-in failed.";
    return res.status(503).json({ error: message });
  }
}
