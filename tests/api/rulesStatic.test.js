'use strict';

// Always-on text checks of firestore.rules and the files around it. They catch an accidental edit
// (for example a loosened lectureSessions rule) even where the emulator cannot run. Behaviour is
// tested for real in tests/rules/ against the emulator.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const block = (re) => {
  const m = re.exec(rules);
  assert.ok(m, `rule not found: ${re}`);
  return m[0];
};

test('lectureSessions: only the owner may read (admins have no direct read), and no client may write', () => {
  const b = block(/match \/lectureSessions\/\{sessionId\} \{[\s\S]*?\n    \}/);
  assert.match(b, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.doesNotMatch(b, /isAdmin/);
  assert.match(b, /allow create, update, delete: if false;/);
  assert.doesNotMatch(b, /allow (write|create|update|delete)[^;]*if (true|isAdmin|signedIn|isOwner)/);
});

test('courses: free must be a bool and monitoring "on" needs free == false', () => {
  const b = block(/function validCourse\(d\) \{[\s\S]*?\n    \}/);
  assert.match(b, /d\.free is bool/);
  assert.match(b, /d\.monitoring in \['on', 'off'\]/);
  assert.match(b, /d\.get\('monitoring', 'off'\) != 'on' \|\| d\.get\('free', true\) == false/);
});

test('parent course is checked with get()/exists(): "on" needs a published course with free == false', () => {
  const allows = block(/function courseAllowsMonitoring\(classId\) \{[\s\S]*?\n    \}/);
  assert.match(allows, /exists\(\/databases\/\$\(database\)\/documents\/courses\/\$\(classId\)\)/);
  assert.match(allows, /get\('status', ''\) == 'published'/);
  assert.match(allows, /get\('free', true\) == false/); // a missing field defaults to TRUE (free)
  assert.doesNotMatch(allows, /get\('free', false\)/);
  const opt = block(/function optSetting\(d\) \{[\s\S]*?\n    \}/);
  assert.match(opt, /d\.monitoring in \['inherit', 'off'\]/);
  assert.match(opt, /d\.monitoring == 'on' && courseAllowsMonitoring\(d\.classId\)/);
  assert.doesNotMatch(opt, /'on', 'off'\]/); // "on" is never in a list that skips the course check
  // classId must be validated before it is used in a path.
  for (const fn of ['validBatch', 'validLecture']) {
    const b = block(new RegExp(`function ${fn}\\(d\\) \\{[\\s\\S]*?\\n    \\}`));
    assert.ok(b.indexOf('okClass(d)') > -1 && b.indexOf('okClass(d)') < b.indexOf('optSetting(d)'), fn);
  }
});

test('enrollments must point at a real, published batch of the named course', () => {
  const b = block(/match \/users\/\{uid\}\/enrollments\/\{batchId\} \{[\s\S]*?\n    \}/);
  assert.match(b, /exists\(\/databases\/\$\(database\)\/documents\/batches\/\$\(batchId\)\)/);
  assert.match(b, /get\('status', ''\) == 'published'/);
  assert.match(b, /get\('classId', ''\) == request\.resource\.data\.classId/);
});

test('batches and lectures accept only inherit, on or off', () => {
  assert.match(block(/function optSetting\(d\) \{[\s\S]*?\n    \}/), /'inherit', 'off'/);
  assert.match(block(/function validBatch\(d\) \{[\s\S]*?\n    \}/), /optSetting\(d\)/);
  assert.match(block(/function validLecture\(d\) \{[\s\S]*?\n    \}/), /optSetting\(d\)/);
});

test('every content collection stays admin-write only and the catch-all deny remains', () => {
  for (const c of ['courses', 'batches', 'lectures']) {
    const b = block(new RegExp(`match /${c}/\\{id\\} \\{[\\s\\S]*?\\n    \\}`));
    // lectures split create and update (publication-time rules, tested below); the others keep the single rule
    if (c === 'lectures') assert.match(b, /allow create: if isAdmin\(\) && /), assert.match(b, /allow update: if isAdmin\(\) && /);
    else assert.match(b, /allow create, update: if isAdmin\(\)/);
    assert.match(b, /allow delete: if isAdmin\(\);/);
  }
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});

test('indexes cover the lectureSessions queries and firebase.json points at the files', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8'));
  const keys = idx.indexes.filter((i) => i.collectionGroup === 'lectureSessions').map((i) => i.fields.map((f) => `${f.fieldPath}:${f.order}`).join(','));
  for (const first of ['uid', 'lectureId', 'courseId']) assert.ok(keys.includes(`${first}:ASCENDING,startedAtMs:DESCENDING`), first);
  const fb = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  assert.equal(fb.firestore.rules, 'firestore.rules');
  assert.equal(fb.firestore.indexes, 'firestore.indexes.json');
});

test('consents, auditEvents and lectureSessions: no admin browser read (admins use the audited APIs); owner read only where needed', () => {
  const c = block(/match \/consents\/\{consentId\} \{[\s\S]*?\n    \}/);
  assert.match(c, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.match(c, /allow create, update, delete: if false;/);
  const a = block(/match \/auditEvents\/\{eventId\} \{[\s\S]*?\n    \}/);
  assert.match(a, /allow read, create, update, delete: if false;/);
  const l = block(/match \/lectureSessions\/\{sessionId\} \{[\s\S]*?\n    \}/);
  assert.match(l, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.match(l, /allow create, update, delete: if false;/);
  for (const [name, b] of [['consents', c], ['auditEvents', a], ['lectureSessions', l]]) {
    assert.doesNotMatch(b, /isAdmin/, `${name} must not mention isAdmin`);
    assert.doesNotMatch(b, /allow (write|create|update|delete)[^;]*if (true|signedIn|isOwner)/, name);
  }
});

test('engagementSessions: server-written only; owner read only (admins use the aggregate API); nothing writable from a browser', () => {
  const e = block(/match \/engagementSessions\/\{sessionId\} \{[\s\S]*?\n    \}/);
  assert.match(e, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.doesNotMatch(e, /isAdmin/);
  assert.match(e, /allow create, update, delete: if false;/);
  assert.doesNotMatch(e, /allow (write|create|update|delete)[^;]*if (true|isAdmin|signedIn|isOwner)/);
});

test('activeEngagement, engagementWindows, engagementSnapshots, engagementErasures: no browser access at all, admin included', () => {
  for (const [name, param] of [['activeEngagement', 'id'], ['engagementWindows', 'lectureId'], ['engagementSnapshots', 'lectureId'], ['engagementErasures', 'uid'], ['engagementMeta', 'id']]) {
    const b = block(new RegExp(`match \\/${name}\\/\\{${param}\\} \\{[\\s\\S]*?\\n    \\}`));
    assert.match(b, /allow read, write: if false;/, name);
    assert.doesNotMatch(b, /if (true|isAdmin|signedIn)/, name);
  }
});

test('RETENTION_ENGAGEMENT_DAYS is empty in .env.example (retention period pending legal approval)', () => {
  const env = fs.readFileSync(path.join(__dirname, '../../.env.example'), 'utf8');
  assert.match(env, /^RETENTION_ENGAGEMENT_DAYS=$/m);
});

test('attendanceRecords: only the owner may read, admins have no direct read, and no client may create, update or delete', () => {
  const b = block(/match \/attendanceRecords\/\{attendanceId\} \{[\s\S]*?\n    \}/);
  assert.match(b, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.doesNotMatch(b, /isAdmin/);
  assert.match(b, /allow create, update, delete: if false;/);
  assert.equal((b.match(/allow /g) || []).length, 2); // no extra allow was added
});

test('lectureProgress: only the owner may read, admins have no direct read, and no client may write (completion cannot be forged)', () => {
  const b = block(/match \/lectureProgress\/\{progressId\} \{[\s\S]*?\n    \}/);
  assert.match(b, /allow read: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.doesNotMatch(b, /isAdmin/);
  assert.match(b, /allow create, update, delete: if false;/);
});

test('lectures: publishedAt / unpublishedAt can only be the server clock and publishedAt is immutable once set', () => {
  const b = block(/match \/lectures\/\{id\} \{[\s\S]*?\n    \}/);
  assert.match(b, /allow create: if isAdmin\(\) && validLecture\(request\.resource\.data\) && validPublicationOnCreate\(request\.resource\.data\);/);
  assert.match(b, /allow update: if isAdmin\(\) && validLecture\(request\.resource\.data\) && validPublicationOnUpdate\(resource\.data, request\.resource\.data\);/);
  assert.doesNotMatch(b, /allow (write|create, update)/);
  const create = block(/function validPublicationOnCreate\(d\) \{[\s\S]*?\n    \}/);
  assert.match(create, /pubOf\(d\) == request\.time/);
  const update = block(/function validPublicationOnUpdate\(o, n\) \{[\s\S]*?\n    \}/);
  assert.match(update, /pubOf\(n\) == pubOf\(o\)/); // immutable once set
  assert.match(update, /unpubOf\(n\) == request\.time/);
  assert.match(update, /unpubOf\(n\) == null/);
  // no rule may let a client-supplied number or an arbitrary timestamp stand in for the server clock
  assert.doesNotMatch(update + create, /publishedAtMs/);
  assert.doesNotMatch(update + create, /request\.time\s*[<>+-]/);
});

test('chat levels: only auto/9/10/neet can be chosen; a chat that already has an old level may keep it but not switch to one', () => {
  assert.match(rules, /function validLevel\(v\) \{\s*return v in \['auto', '9', '10', 'neet'\];/);
  assert.match(rules, /function retiredLevel\(v\) \{\s*return v in \['11', '12', 'jee'\];/);
  const create = block(/function validChatCreate\(d\) \{[\s\S]*?\n    \}/);
  assert.match(create, /validLevel\(d\.classLevel\)/);
  assert.doesNotMatch(create, /retiredLevel/);
  const update = block(/function validChatUpdate\(before, after\) \{[\s\S]*?\n    \}/);
  assert.match(update, /validLevel\(after\.classLevel\) \|\| \(retiredLevel\(after\.classLevel\) && after\.classLevel == before\.classLevel\)/);
});
