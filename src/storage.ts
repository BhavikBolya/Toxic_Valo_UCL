export type StorageResult = {
  key: string;
  value: string | null;
  shared: boolean;
  error?: string;
};

function cacheLocally(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The local cache is optional; shared storage remains the source of truth.
  }
}

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let message = `Storage request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.error === "string") message = body.error;
    } catch {
      // The response may be an HTML fallback from the local Vite server.
    }
    throw new Error(message);
  }
  return response;
}

async function readJson(response: Response): Promise<{ value?: unknown }> {
  try {
    return await response.json();
  } catch {
    throw new Error("Prediction storage returned an invalid response. It may not be deployed or may be missing Firebase configuration.");
  }
}

const storage = {
  async get(key: string): Promise<StorageResult> {
    try {
      const response = await request(`/api/db?key=${encodeURIComponent(key)}`);
      const data = await readJson(response);
      if (typeof data.value !== "string" && data.value !== null) {
        throw new Error("Storage returned an invalid value");
      }
      if (data.value !== null) return { key, value: data.value, shared: true };
      const backup = localStorage.getItem(key);
      return backup === null
        ? { key, value: null, shared: true }
        : { key, value: backup, shared: false, error: "Loaded this device's backup; it has not been shared yet." };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shared storage is unavailable";
      const value = localStorage.getItem(key);
      return { key, value, shared: false, error: message };
    }
  },

  async set(key: string, value: string): Promise<StorageResult> {
    try {
      await request("/api/db", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", key, value }),
      });
      cacheLocally(key, value);
      return { key, value, shared: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shared storage is unavailable";
      localStorage.setItem(key, value);
      return { key, value, shared: false, error: message };
    }
  },

  async delete(key: string): Promise<StorageResult> {
    try {
      await request("/api/db", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", key }),
      });
      cacheLocally(key, null);
      return { key, value: null, shared: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Shared storage is unavailable";
      localStorage.removeItem(key);
      return { key, value: null, shared: false, error: message };
    }
  },
};

export default storage;
