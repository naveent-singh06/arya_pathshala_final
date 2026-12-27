'use strict';

// A small in-memory stand-in for the parts of Firestore (Admin SDK) the lecture-session API uses.

/**
 * What the real Firestore (Admin SDK) refuses in a document, enforced here so this stand-in cannot hide it: an array directly inside an
 * array (INVALID_ARGUMENT 3, "Cannot convert an array value in an array value."), a value of undefined (the Admin SDK throws unless
 * ignoreUndefinedProperties is set, and this project does not set it), a function and a symbol. Checked on the RAW value, before any JSON copy.
 */
function assertFirestoreSafe(value, path = 'data', inArray = false) {
  if (value === undefined) throw Object.assign(new Error(`Cannot use "undefined" as a Firestore value (found at ${path}).`), { code: 'firestore-undefined' });
  if (typeof value === 'function' || typeof value === 'symbol') throw Object.assign(new Error(`${typeof value} is not a Firestore value (found at ${path}).`), { code: 'firestore-invalid' });
  if (Array.isArray(value)) {
    if (inArray) throw Object.assign(new Error(`3 INVALID_ARGUMENT: Cannot convert an array value in an array value. (found at ${path})`), { code: 3 });
    value.forEach((v, i) => assertFirestoreSafe(v, `${path}[${i}]`, true));
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) assertFirestoreSafe(v, `${path}.${k}`, false);
  }
}

class FakeDb {
  constructor(seed = {}) {
    this.data = new Map(Object.entries(seed)); // "collection/id" -> object
    this.writes = [];
    this.fail = null; // test hook: (op, path) => true makes that write throw, to simulate a failing database
    this.afterRead = null; // test hook: async (path) => {} awaited AFTER the value was read and BEFORE it is returned: a write made there is missed by this read
    this.beforeRead = null; // test hook: async (path) => {} awaited before every read, so a test can run another request in the MIDDLE of one
    this.versions = new Map(); // path -> number, raised on every write: lets transactions detect a conflicting write, like Firestore
    this.collVersions = new Map(); // collection path -> number, raised when any document directly inside it is written: lets transactions detect a conflict with a QUERY or collection read (coarse: any write in the collection counts)
  }
  _bump(path) {
    this.versions.set(path, (this.versions.get(path) || 0) + 1);
    const parent = path.slice(0, path.lastIndexOf('/'));
    this.collVersions.set(parent, (this.collVersions.get(parent) || 0) + 1);
  }
  async _hook(path) {
    if (this.beforeRead) await this.beforeRead(path);
  }
  _check(op, path) {
    if (this.fail && this.fail(op, path)) throw new Error(`simulated failure: ${op} ${path}`);
  }
  _key(path) {
    return path;
  }
  collection(name, prefix = '') {
    const base = `${prefix}${name}`;
    const db = this;
    return {
      base,
      doc(id) {
        const path = `${base}/${id}`;
        return {
          path,
          async get() {
            await db._hook(path);
            const v = db.data.get(path);
            if (db.afterRead) await db.afterRead(path);
            return { exists: v !== undefined, id, data: () => (v === undefined ? undefined : JSON.parse(JSON.stringify(v))) };
          },
          async create(value) {
            assertFirestoreSafe(value, path);
            if (db.data.has(path)) throw new Error('already exists');
            db._check('create', path);
            db.writes.push(['create', path]);
            db.data.set(path, JSON.parse(JSON.stringify(value)));
            db._bump(path);
          },
          async set(value) {
            assertFirestoreSafe(value, path);
            db._check('set', path);
            db.writes.push(['set', path]);
            db.data.set(path, JSON.parse(JSON.stringify(value)));
            db._bump(path);
          },
          async delete() {
            db._check('delete', path);
            db.writes.push(['delete', path]);
            db.data.delete(path);
            db._bump(path);
          },
          collection: (sub) => db.collection(sub, `${path}/`),
        };
      },
      where(field, op, value) {
        const filters = [[field, op, value]];
        let max = Infinity;
        const q = {
          base,
          where(f, o, v) {
            filters.push([f, o, v]);
            return q;
          },
          limit(n) {
            max = n;
            return q;
          },
          async get() {
            await db._hook(`${base}?query`);
            const docs = [];
            for (const [path, v] of db.data) {
              if (!path.startsWith(`${base}/`) || path.slice(base.length + 1).includes('/')) continue;
              if (filters.every(([f, , val]) => v[f] === val)) docs.push({ id: path.slice(base.length + 1), data: () => JSON.parse(JSON.stringify(v)) });
              if (docs.length >= max) break;
            }
            return { docs };
          },
        };
        return q;
      },
      limit(n) {
        const self = this;
        return { async get() { const r = await self.get(); return { docs: r.docs.slice(0, n) }; } };
      },
      async get() {
        await db._hook(`${base}?query`);
        const docs = [];
        for (const [path, v] of db.data) {
          if (path.startsWith(`${base}/`) && !path.slice(base.length + 1).includes('/')) docs.push({ id: path.slice(base.length + 1), data: () => JSON.parse(JSON.stringify(v)) });
        }
        return { docs };
      },
    };
  }
  /**
   * Optimistic transactions like Firestore's: writes are buffered, and at commit every document READ is checked; if any was
   * written by someone else in the meantime the attempt is thrown away and the function runs again (up to 5 times).
   * Collection and query reads are tracked at collection level (any write inside the collection after the read is a conflict). This is still one process, so it models conflicts between interleaved requests, not a real server.
   */
  async runTransaction(fn) {
    const db = this;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reads = new Map();
      const collReads = new Map(); // collection and query reads, tracked at collection level
      const buffer = [];
      const tx = {
        async get(ref) {
          if (ref.path && !ref.where) reads.set(ref.path, db.versions.get(ref.path) || 0);
          else if (ref.base !== undefined && !collReads.has(ref.base)) collReads.set(ref.base, db.collVersions.get(ref.base) || 0);
          return ref.get();
        },
        update(ref, values) { assertFirestoreSafe(values, ref.path); buffer.push(['update', ref.path, values]); },
        set(ref, values) { assertFirestoreSafe(values, ref.path); buffer.push(['set', ref.path, values]); },
        create(ref, values) { assertFirestoreSafe(values, ref.path); buffer.push(['create', ref.path, values]); },
        delete(ref) { buffer.push(['delete', ref.path]); },
      };
      const result = await fn(tx);
      let conflict = false;
      for (const [path, v] of reads) if ((db.versions.get(path) || 0) !== v) conflict = true;
      for (const [base, v] of collReads) if ((db.collVersions.get(base) || 0) !== v) conflict = true;
      if (conflict) continue;
      // Commit: validate first, then apply, so a failed transaction changes nothing.
      const view = new Map(db.data);
      for (const [op, path, values] of buffer) {
        if (op === 'update' && !view.has(path)) throw new Error('no document to update');
        if (op === 'create' && view.has(path)) throw new Error('already exists');
        db._check(op, path);
        if (op === 'delete') view.delete(path);
        else if (op === 'update') view.set(path, { ...view.get(path), ...values });
        else view.set(path, JSON.parse(JSON.stringify(values)));
      }
      for (const [op, path] of buffer) db.writes.push([op, path]);
      db.data = view;
      for (const [, path] of buffer) db._bump(path);
      return result;
    }
    throw new Error('transaction kept conflicting');
  }
}

module.exports = { FakeDb, assertFirestoreSafe };
