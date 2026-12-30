export type StorageResult = {
  key: string;
  value: string | null;
};

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, credentials: "same-origin" });
  if (!response.ok) {
    const text = await response.text();
    let message = "";
    try {
      const body: unknown = JSON.parse(text);
      if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") {
        message = body.error;
      }
    } catch {
      message = "";
    }
    if (!message) {
      const details = text.trim().slice(0, 200);
      message = details
        ? `Prediction request failed (${response.status}): ${details}`
        : `Prediction request failed (${response.status}).`;
    }
    throw new Error(message);
  }
  return response;
}

async function responseJson(response: Response): Promise<{ value?: unknown }> {
  try {
    return await response.json();
  } catch {
    throw new Error("Prediction API returned an invalid response.");
  }
}

const storage = {
  async get(key: string, matchId?: string): Promise<StorageResult> {
    const query = new URLSearchParams({ key });
    if (matchId) query.set("matchId", matchId);
    const response = await request(`/api/db?${query}`);
    const data = await responseJson(response);
    if (typeof data.value !== "string" && data.value !== null) {
      throw new Error("Prediction API returned an invalid value.");
    }
    return { key, value: data.value ?? null };
  },

  async set(key: string, value: string): Promise<StorageResult> {
    await request("/api/db", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set", key, value }),
    });
    return { key, value };
  },
};

export default storage;
