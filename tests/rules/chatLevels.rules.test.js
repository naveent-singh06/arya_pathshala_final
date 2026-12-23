'use strict';

// Firestore rules for AI Tutor chat levels. Run with `npm run test:rules` (needs the emulator) or in CI
// (.github/workflows, job "rules"). Only Auto, Class 9, Class 10 and NEET can be chosen. Chats that already carry a
// retired level (11, 12, jee) keep working, but cannot be switched to a retired level and no new chat can have one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, setDoc, updateDoc, getDoc, serverTimestamp } = require('firebase/firestore');

let env;
const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const CURRENT = ['auto', '9', '10', 'neet'];
const RETIRED = ['11', '12', 'jee'];

const newChat = (classLevel) => ({ title: 'Doubt', subject: 'physics', classLevel, language: 'english', createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
const chatRef = (db, id = 'c1') => doc(db, 'users', 'alice', 'chats', id);

async function seed(id, classLevel) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(chatRef(ctx.firestore(), id), { title: 'Old', subject: 'physics', classLevel, language: 'english', preview: 'p', searchText: 's', createdAt: new Date(), updatedAt: new Date() });
  });
}

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-arya-rules',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(async () => env && env.cleanup());
test.beforeEach(async () => { await env.clearFirestore(); });

test('1. a new chat with auto, 9, 10 or neet is allowed', async () => {
  for (const lvl of CURRENT) await assertSucceeds(setDoc(chatRef(alice(), `new-${lvl}`), newChat(lvl)));
});

test('2. a new chat with 11, 12 or jee is rejected', async () => {
  for (const lvl of RETIRED) await assertFails(setDoc(chatRef(alice(), `new-${lvl}`), newChat(lvl)));
});

test('3. an old chat at 11, 12 or jee can still get a preview, searchText and updatedAt without changing classLevel', async () => {
  for (const lvl of RETIRED) {
    await seed(`old-${lvl}`, lvl);
    await assertSucceeds(updateDoc(chatRef(alice(), `old-${lvl}`), { preview: 'new reply', searchText: 'new text', updatedAt: serverTimestamp() }));
    let stored;
    await env.withSecurityRulesDisabled(async (ctx) => { stored = (await getDoc(chatRef(ctx.firestore(), `old-${lvl}`))).data(); });
    assert.equal(stored.classLevel, lvl); // the stored level is untouched
    assert.equal(stored.preview, 'new reply');
  }
});

test('3b. re-sending the same retired level unchanged is also fine, but a different retired level is not', async () => {
  await seed('old', '11');
  await assertSucceeds(updateDoc(chatRef(alice(), 'old'), { classLevel: '11', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(chatRef(alice(), 'old'), { classLevel: '12', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(chatRef(alice(), 'old'), { classLevel: 'jee', updatedAt: serverTimestamp() }));
});

test('4. an old chat can be switched to auto, 9, 10 or neet', async () => {
  for (const from of RETIRED) {
    for (const to of CURRENT) {
      await seed('old', from);
      await assertSucceeds(updateDoc(chatRef(alice(), 'old'), { classLevel: to, updatedAt: serverTimestamp() }));
    }
  }
});

test('5. a chat at a current level cannot be switched to 11, 12 or jee', async () => {
  for (const from of CURRENT) {
    for (const to of RETIRED) {
      await seed('cur', from);
      await assertFails(updateDoc(chatRef(alice(), 'cur'), { classLevel: to, updatedAt: serverTimestamp() }));
    }
  }
});

test('6. another user cannot create, update or read a chat of this user', async () => {
  await seed('c1', 'auto');
  await seed('old', '11');
  await assertFails(updateDoc(chatRef(bob(), 'c1'), { classLevel: '9', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(chatRef(bob(), 'old'), { preview: 'x', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(chatRef(bob(), 'bobs'), newChat('auto')));
  await assertFails(getDoc(chatRef(bob(), 'c1')));
});
