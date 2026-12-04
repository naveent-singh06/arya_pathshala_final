'use strict';

// Firestore rules for consents and auditEvents. Run with `npm run test:rules` (needs the emulator) or on GitHub
// (.github/workflows/rules-test.yml). The always-on text check is tests/api/rulesStatic.test.js.
// There is no "guardian" account: a guardian is not a Firebase user, an administrator records their decision.
// So "guardian access" below means any OTHER signed-in person who is not the student.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where } = require('firebase/firestore');

let env;
const admin = () => env.authenticatedContext('admin1', { admin: true }).firestore();
const alice = () => env.authenticatedContext('alice').firestore();
const guardian = () => env.authenticatedContext('guardian-of-alice').firestore();
const anon = () => env.unauthenticatedContext().firestore();
const consent = (uid = 'alice') => ({ uid, courseId: 'paid', status: 'active', ageBand: '13to17', ageVerified: true, studentAssent: true, guardian: { status: 'verified' }, policyVersion: 'draft-0', expiresAtMs: 1 });

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-arya-rules',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
test.after(async () => env && env.cleanup());
test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'consents', 'alice_paid'), consent('alice'));
    await setDoc(doc(db, 'consents', 'bob_paid'), consent('bob'));
    await setDoc(doc(db, 'auditEvents', 'e1'), { type: 'age_verified', uid: 'alice', by: 'admin1', evidenceRef: 'ticket-1', atMs: 1 });
  });
});

test('student: reads only their own consent', async () => {
  await assertSucceeds(getDoc(doc(alice(), 'consents', 'alice_paid')));
  await assertFails(getDoc(doc(alice(), 'consents', 'bob_paid')));
  await assertFails(getDocs(collection(alice(), 'consents'))); // no listing everybody
  await assertSucceeds(getDocs(query(collection(alice(), 'consents'), where('uid', '==', 'alice'))));
});

test('student: can never write, edit or delete a consent record (server-controlled)', async () => {
  const db = alice();
  await assertFails(setDoc(doc(db, 'consents', 'alice_paid'), { ...consent('alice'), ageVerified: true }));
  await assertFails(updateDoc(doc(db, 'consents', 'alice_paid'), { ageVerified: true }));
  await assertFails(updateDoc(doc(db, 'consents', 'alice_paid'), { guardian: { status: 'verified' } }));
  await assertFails(updateDoc(doc(db, 'consents', 'alice_paid'), { status: 'active', expiresAtMs: 9999999999999 }));
  await assertFails(setDoc(doc(db, 'consents', 'alice_new'), consent('alice')));
  await assertFails(deleteDoc(doc(db, 'consents', 'alice_paid')));
});

test('another signed-in person (a guardian has no account) cannot read or write the student consent', async () => {
  const db = guardian();
  await assertFails(getDoc(doc(db, 'consents', 'alice_paid')));
  await assertFails(updateDoc(doc(db, 'consents', 'alice_paid'), { guardian: { status: 'verified' } }));
  await assertFails(setDoc(doc(db, 'consents', 'x'), consent('guardian-of-alice')));
});

test('signed-out visitors cannot read or write consents or audit events', async () => {
  const db = anon();
  await assertFails(getDoc(doc(db, 'consents', 'alice_paid')));
  await assertFails(getDoc(doc(db, 'auditEvents', 'e1')));
  await assertFails(setDoc(doc(db, 'consents', 'x'), consent('x')));
});

test('admin: can NOT read consents or the audit log directly (the audited API is the only way), and cannot write them', async () => {
  const db = admin();
  await assertFails(getDoc(doc(db, 'consents', 'bob_paid')));
  await assertFails(getDocs(collection(db, 'consents')));
  await assertFails(getDoc(doc(db, 'auditEvents', 'e1')));
  await assertFails(getDocs(collection(db, 'auditEvents')));
  await assertFails(setDoc(doc(db, 'consents', 'bob_paid'), consent('bob')));
  await assertFails(updateDoc(doc(db, 'consents', 'bob_paid'), { ageVerified: false }));
  await assertFails(deleteDoc(doc(db, 'consents', 'bob_paid')));
  await assertFails(setDoc(doc(db, 'auditEvents', 'e2'), { type: 'x' }));
  await assertFails(updateDoc(doc(db, 'auditEvents', 'e1'), { type: 'edited' }));
  await assertFails(deleteDoc(doc(db, 'auditEvents', 'e1')));
});

test('audit events: students (even the subject of the event) cannot read, write or erase them', async () => {
  const db = alice();
  await assertFails(getDoc(doc(db, 'auditEvents', 'e1')));
  await assertFails(getDocs(collection(db, 'auditEvents')));
  await assertFails(setDoc(doc(db, 'auditEvents', 'e3'), { type: 'forged', uid: 'alice' }));
  await assertFails(deleteDoc(doc(db, 'auditEvents', 'e1')));
});

test('engagementSessions: the student reads only their own, nobody else, no browser (even admin) can write', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'engagementSessions', 's1'), { uid: 'alice', lectureId: 'L1', counters: { facingMs: 1 } });
    await setDoc(doc(ctx.firestore(), 'engagementSessions', 's2'), { uid: 'bob', lectureId: 'L1', counters: { facingMs: 1 } });
  });
  await assertSucceeds(getDoc(doc(alice(), 'engagementSessions', 's1')));
  await assertFails(getDoc(doc(alice(), 'engagementSessions', 's2')));
  await assertFails(getDoc(doc(guardian(), 'engagementSessions', 's1')));
  await assertFails(getDoc(doc(anon(), 'engagementSessions', 's1')));
  await assertFails(getDoc(doc(admin(), 'engagementSessions', 's2'))); // admins see aggregates through the API only
  for (const db of [alice(), admin(), anon()]) {
    await assertFails(setDoc(doc(db, 'engagementSessions', 'new'), { uid: 'alice', counters: { facingMs: 999999 } }));
    await assertFails(updateDoc(doc(db, 'engagementSessions', 's1'), { 'counters.facingMs': 999999 }));
    await assertFails(deleteDoc(doc(db, 'engagementSessions', 's1')));
  }
});

test('activeEngagement, engagementWindows, engagementSnapshots and engagementErasures: no browser access, admin included', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const c of ['activeEngagement', 'engagementWindows', 'engagementSnapshots', 'engagementErasures', 'engagementMeta']) await setDoc(doc(ctx.firestore(), c, 'x1'), { a: 1 });
  });
  for (const c of ['activeEngagement', 'engagementWindows', 'engagementSnapshots', 'engagementErasures', 'engagementMeta']) {
    for (const db of [alice(), admin(), anon()]) {
      await assertFails(getDoc(doc(db, c, 'x1')));
      await assertFails(setDoc(doc(db, c, 'x2'), { a: 1 }));
      await assertFails(deleteDoc(doc(db, c, 'x1')));
    }
  }
});
