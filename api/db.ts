const runtime = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
const PROJECT_ID = runtime.process?.env?.FIREBASE_PROJECT_ID;
const ALLOWED_KEYS = new Set(["ucl_preds", "ucl_matches"]);

type Request = {
  method?: string;
  body?: { action?: string; key?: string; value?: string };
  query?: { key?: string | string[] };
};

type Response = {
  setHeader(name: string, value: string): void;
  status(code: number): Response;
  json(body: unknown): Response;
  end(): void;
};

function validKey(key: unknown): key is string {
  return typeof key === "string" && ALLOWED_KEYS.has(key);
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!PROJECT_ID) {
    return res.status(503).json({ error: "Shared storage is not configured: set FIREBASE_PROJECT_ID in Vercel." });
  }

  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/(default)/documents/ucl`;
  const body = req.body || {};
  const key = req.method === "GET" ? req.query?.key : body.key;

  if (!validKey(key)) {
    return res.status(400).json({ error: "Invalid key. Use ucl_preds or ucl_matches." });
  }

  try {
    if (req.method === "GET") {
      const response = await fetch(`${base}/${key}`);
      if (response.status === 404) return res.status(200).json({ key, value: null });
      if (!response.ok) {
        return res.status(502).json({ error: `Firestore read failed (${response.status}). Check Firestore access and rules.` });
      }
      const doc = await response.json();
      const value = doc.fields?.value?.stringValue;
      return res.status(200).json({ key, value: typeof value === "string" ? value : null });
    }

    if (body.action === "set") {
      if (typeof body.value !== "string" || body.value.length > 900000) {
        return res.status(400).json({ error: "Value must be a string smaller than 900 KB." });
      }
      const response = await fetch(`${base}/${key}?updateMask.fieldPaths=value`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { value: { stringValue: body.value } } }),
      });
      if (!response.ok) {
        return res.status(502).json({ error: `Firestore write failed (${response.status}). Check Firestore access and rules.` });
      }
      return res.status(200).json({ ok: true, key });
    }

    if (body.action === "delete") {
      const response = await fetch(`${base}/${key}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) {
        return res.status(502).json({ error: `Firestore delete failed (${response.status}). Check Firestore access and rules.` });
      }
      return res.status(200).json({ ok: true, deleted: key });
    }

    return res.status(400).json({ error: "Invalid action. Use set or delete." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Firestore error";
    return res.status(502).json({ error: `Firestore request failed: ${message}` });
  }
}