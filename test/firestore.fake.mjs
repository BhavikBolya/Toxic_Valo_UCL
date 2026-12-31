// Minimal in-memory Firestore double for API handler tests.
// Mirrors the subset of the Admin SDK surface used by api/auth.ts and api/db.ts.
export class FakeFirestoreDoc {
  constructor(id, data) {
    this.id = id;
    this._data = data || null;
    this.exists = data !== null && data !== undefined;
  }
  data() { return this._data; }
  get ref() { return this; }
  async update(fields) {
    this._data = { ...this._data, ...fields };
    this.exists = true;
  }
  async create(data) {
    if (this.exists) {
      const err = new Error("already-exists");
      err.code = 6;
      throw err;
    }
    this._data = { ...data };
    this.exists = true;
  }
}

export class FakeFirestoreCollection {
  constructor() {
    this.docs = new Map();
    this._where = null;
    this._limit = null;
  }
  doc(id) {
    if (!this.docs.has(id)) this.docs.set(id, new FakeFirestoreDoc(id, null));
    return this.docs.get(id);
  }
  where(field, op, value) {
    this._where = [field, op, value];
    return this;
  }
  limit(n) {
    this._limit = n;
    return this;
  }
  async get() {
    let docs = [...this.docs.values()];
    if (this._where) {
      const [field, op, value] = this._where;
      docs = docs.filter((d) => {
        const v = d.data()?.[field];
        if (op === "==") return v === value;
        return true;
      });
    }
    if (this._limit != null) docs = docs.slice(0, this._limit);
    return {
      docs: docs.map((d) => ({
        id: d.id,
        data: () => d.data(),
        exists: d.exists,
        ref: { update: async (fields) => d.update(fields), data: () => d.data() },
      })),
    };
  }
}

export class FakeFirestore {
  constructor() {
    this.collections = new Map();
  }
  collection(path) {
    if (!this.collections.has(path)) this.collections.set(path, new FakeFirestoreCollection());
    return this.collections.get(path);
  }
  async runTransaction(fn) {
    const writes = [];
    const tx = {
      get: async (ref) => ({ exists: ref.exists, data: () => ref.data() }),
      set: async (ref, data) => writes.push({ ref, data }),
    };
    await fn(tx);
    for (const { ref, data } of writes) {
      ref.exists = true;
      ref._data = { ...ref._data, ...data };
    }
  }
}
