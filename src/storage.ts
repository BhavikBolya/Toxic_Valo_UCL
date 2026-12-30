export type StorageResult = {
  key: string;
  value: string | null;
};

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, { ...init, credentials: "same-origin" });
  if (!response.ok) {
    let message = `Prediction request failed (${response.status}).`;
    try {
      const body = await response.json();
      if (typeof body.error === "string") message = body.error;
    } catch {
      // The response may be a Vercel fallback page rather than JSON.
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
  async get(key: string): Promise<StorageResult> {
    const response = await request(`/api/db?key=${encodeURIComponent(key)}`);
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
