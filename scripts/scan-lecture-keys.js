#!/usr/bin/env node
'use strict';

/**
 * READ-ONLY scan of the `lectures` collection: which field names exist, and how many lectures carry each. It prints key NAMES and COUNTS
 * only (never a value, a title, a link or an id), and performs no write, delete or update. Its purpose is to let the owner decide, with
 * evidence, whether a `hasOnly` key allow-list can be added to the lectures rule without locking out a field the Admin screen already writes.
 *
 * Run it yourself with your own credentials (this repository never holds or asks for any):
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/your-key.json node scripts/scan-lecture-keys.js
 * or against the emulator:  FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/scan-lecture-keys.js
 */

const PAGE = 300;

/** `db` needs only collection(name).orderBy('__name__').limit(n).startAfter(snap).get(): reads. Returns { total, keys: {name: count} }. */
async function scanLectureKeys(db) {
  const names = [];
  let total = 0;
  let last = null;
  for (;;) {
    let q = db.collection('lectures').orderBy('__name__').limit(PAGE);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty || snap.docs.length === 0) break;
    for (const d of snap.docs) {
      total += 1;
      names.push(...Object.keys(d.data() || {}));
    }
    last = snap.docs[snap.docs.length - 1];
    if (snap.docs.length < PAGE) break;
  }
  const tally = {};
  for (const k of names) tally[`k:${k}`] = (tally[`k:${k}`] || 0) + 1; // prefixed so a field called "__proto__" cannot misbehave
  const keys = {};
  for (const name of [...new Set(names)].sort()) keys[name] = tally[`k:${name}`];
  return { total, keys };
}

function format({ total, keys }) {
  const lines = [`lectures scanned: ${total}`, 'field name : lectures that have it'];
  for (const [k, n] of Object.entries(keys)) lines.push(`${k} : ${n}`);
  return lines.join('\n');
}

async function main() {
  const { initializeApp } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const app = initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: process.env.GCLOUD_PROJECT || 'demo-arya-rules' } : undefined, 'scan-lecture-keys');
  console.log(format(await scanLectureKeys(getFirestore(app))));
}

if (require.main === module) {
  main().catch((e) => { console.error(`scan failed: ${e && e.code ? e.code : 'error'}`); process.exit(1); });
}

module.exports = { scanLectureKeys, format };
