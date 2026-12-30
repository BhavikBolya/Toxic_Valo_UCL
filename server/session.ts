import { createHmac, timingSafeEqual } from "node:crypto";
import { USERS } from "../src/users.js";
import type { ApiRequest, ApiResponse } from "./http.js";
import { header } from "./http.js";

const COOKIE_NAME = "ucl_session";
const SESSION_SECONDS = 400 * 24 * 60 * 60;

function sessionSecret(): string {
  const secret = process.env.UCL_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("UCL_SESSION_SECRET must be set to a random value at least 32 bytes long.");
  }
  return secret;
}

function signature(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

export function createSession(name: string): string {
  const payload = Buffer.from(JSON.stringify({
    name,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  })).toString("base64url");
  const signed = signature(payload, sessionSecret()).toString("base64url");
  return `${payload}.${signed}`;
}

export function sessionName(req: ApiRequest): string | null {
  const cookie = header(req, "cookie");
  if (!cookie) return null;

  const token = cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!token) return null;

  const [payload, encodedSignature, extra] = token.split(".");
  if (!payload || !encodedSignature || extra) return null;

  const expected = signature(payload, sessionSecret());
  let received: Buffer;
  try {
    received = Buffer.from(encodedSignature, "base64url");
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      name?: unknown;
      expiresAt?: unknown;
    };
    if (
      typeof data.name !== "string" ||
      !USERS.includes(data.name) ||
      typeof data.expiresAt !== "number" ||
      data.expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return data.name;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: ApiResponse, token: string, secure: boolean): void {
  const secureAttribute = secure ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}${secureAttribute}`,
  );
}

export function clearSessionCookie(res: ApiResponse, secure: boolean): void {
  const secureAttribute = secure ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttribute}`,
  );
}

export function requestIsSecure(req: ApiRequest): boolean {
  return process.env.NODE_ENV === "production" || header(req, "x-forwarded-proto") === "https";
}
