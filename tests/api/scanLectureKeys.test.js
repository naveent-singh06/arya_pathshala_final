'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { scanLectureKeys, format } = require('../../scripts/scan-lecture-keys');

function stubDb(docs, writes) {
  const mk = (list) => ({ empty: list.length === 0, docs: list.map((d, i) => ({ id: `id${i}`, data: () => d })) });
  return {
    collection(name) {
      assert.equal(name, 'lectures');
      let start = 0;
      let lim = 1000;
      const q = {
        orderBy: () => q,
        limit: (n) => { lim = n; return q; },
        startAfter: (snap) => { start = Number(snap.id.slice(2)) + 1; return q; },
        get: async () => mk(docs.slice(start, start + lim).map((d) => d)).docs.length ? { empty: false, docs: docs.slice(start, start + lim).map((d, i) => ({ id: `id${start + i}`, data: () => d })) } : { empty: true, docs: [] },
        set: () => writes.push('set'), update: () => writes.push('update'), delete: () => writes.push('delete'), add: () => writes.push('add'),
      };
      return q;
    },
  };
}

test('counts field names across all pages and prints no values', async () => {
  const docs = Array.from({ length: 650 }, (_, i) => ({ title: `secret title ${i}`, youtubeVideoId: 'dQw4w9WgXcQ', ...(i % 2 ? { publishedAt: 1 } : {}), ...(i === 0 ? { odd: true } : {}) }));
  const writes = [];
  const out = await scanLectureKeys(stubDb(docs, writes));
  assert.equal(out.total, 650);
  assert.deepEqual(out.keys, { odd: 1, publishedAt: 325, title: 650, youtubeVideoId: 650 });
  const text = format(out);
  assert.doesNotMatch(text, /secret|dQw4w9WgXcQ/);
  assert.deepEqual(writes, []);
});

test('an empty collection is reported, not an error', async () => {
  assert.deepEqual(await scanLectureKeys(stubDb([], [])), { total: 0, keys: {} });
});

test('the script source contains no write call', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../scripts/scan-lecture-keys.js'), 'utf8');
  assert.doesNotMatch(src, /\.(set|update|delete|add|create|batch|runTransaction|bulkWriter)\(/);
});
