'use strict';

// Consent, age and guardian verification, and tracking eligibility for the (future) Face Tracker.
//
// NOTHING HERE TURNS A CAMERA ON. This module records consent and verification and answers one question:
// "may tracking run for this student on this lecture?". Today the answer is always NO, on purpose:
//   - CONSENT_WORKFLOW_VERIFIED is false (a server constant: the workflow has not been legally approved);
//   - MINORS_TRACKING_PERMITTED is false (whether anyone under 18 may be tracked is a legal decision still open);
//   - the only verification method is an administrator's offline review, a placeholder until counsel approves a real one.
// Every missing, unknown, expired or failing input means tracking is OFF. The browser is never believed.
//
// Who can change what:
//   student  - record (self-declared age + assent) and revoke their own consent. Nothing else. Never verification.
//   admin    - verify or reject age, verify, reject or withdraw a guardian, run retention. Each action is audited.
//   nobody else, and no browser writes to Firestore at all (firestore.rules).
//
// Stored: ids, small enums, numbers and timestamps only. No name, email, photo, frame, embedding or identity document.
// An admin's evidence reference is an opaque id of an OFFLINE record (e.g. a ticket number); it is kept in the audit log only.

const crypto = require('node:crypto');
const { HttpError } = require('./errors');
const { authenticate } = require('./auth');
const { requireAdmin } = require('./requireAdmin');
const { loadLectureContext, CONSENT_WORKFLOW_VERIFIED } = require('./lectureSession');
const ent = require('./entitlement');
const { readRetentionPolicy, planCleanup, runCleanup } = require('./retention');
const { runCourseErasure, TRACKING_EVENT_TYPES } = require('./engagementData');

const CONSENTS = 'consents';
const AUDIT = 'auditEvents';
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const AGE_BANDS = ['under13', '13to17', '18plus'];
// A DRAFT, not reviewed by a lawyer. Changing the wording must change this id so old consent stops counting.
const POLICY_VERSION = 'draft-0';
const MAX_CALLS_PER_MINUTE = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const CONSENT_VALIDITY_DAYS = 365; // technical default; the real period is a decision for counsel
const GUARDIAN_VALIDITY_DAYS = 365;
const MINORS_TRACKING_PERMITTED = false; // legal decision still open (DPDP s.9: children). Do not flip without counsel.
// No verification method has been legally approved. 'admin_review' = an administrator checked offline, nothing uploaded.
const VERIFICATION_METHODS = ['admin_review'];

const consentId = (uid, courseId) => `${uid}_${courseId}`;
/** Which age bands need a verified guardian. Unknown or missing means yes. */
const needsGuardian = (ageBand) => ageBand !== '18plus';

/**
 * The single decision. Eligible ONLY when every condition holds; `reasons` are machine codes, never personal data.
 * Revoked, expired, outdated or incomplete consent is never eligible, and the stored record is read on every call.
 */
function evaluateTracking({ monitoring, consent, entitled = false, workflowVerified = CONSENT_WORKFLOW_VERIFIED, minorsPermitted = MINORS_TRACKING_PERMITTED, now = Date.now() } = {}) {
  const reasons = [];
  if (!monitoring || monitoring.free !== false) reasons.push('not_available'); // free / unclassified / unknown
  else if (monitoring.allowed !== true) reasons.push('monitoring_off');

  // Paid access is a server-written, unexpired entitlement for this student and course (see entitlement.js). Missing means no.
  if (entitled !== true) reasons.push('not_entitled');

  if (!consent || typeof consent !== 'object') reasons.push('no_consent');
  else {
    if (consent.status === 'revoked') reasons.push('consent_revoked');
    else if (consent.policyVersion !== POLICY_VERSION) reasons.push('consent_outdated');
    else if (consent.studentAssent !== true) reasons.push('no_consent');
    // A missing or non-numeric expiry counts as expired: fail closed.
    if (consent.status !== 'revoked' && !(typeof consent.expiresAtMs === 'number' && consent.expiresAtMs > now)) reasons.push('consent_expired');
    if (consent.ageVerified !== true) reasons.push('age_not_verified');
    if (needsGuardian(consent.ageBand)) {
      const g = consent.guardian || {};
      if (g.status !== 'verified') reasons.push('guardian_not_verified');
      else if (!(typeof g.expiresAtMs === 'number' && g.expiresAtMs > now)) reasons.push('guardian_expired');
      if (minorsPermitted !== true) reasons.push('minor_tracking_not_permitted');
    }
  }
  if (workflowVerified !== true) reasons.push('workflow_unavailable');
  return { eligible: reasons.length === 0, reasons };
}

/** The status word shown to people, derived from the stored fields. */
function deriveStatus(c, now) {
  if (c.status === 'revoked') return 'revoked';
  if (!(typeof c.expiresAtMs === 'number' && c.expiresAtMs > now)) return 'expired';
  if ((c.ageVerification && c.ageVerification.status === 'rejected') || (c.guardian && c.guardian.status === 'rejected')) return 'rejected';
  if (c.ageVerified !== true) return needsGuardian(c.ageBand) ? 'pending_guardian' : 'student_assent_recorded';
  if (needsGuardian(c.ageBand) && !(c.guardian && c.guardian.status === 'verified' && c.guardian.expiresAtMs > now)) return 'pending_guardian';
  return 'active';
}

/** The dashboard's filter bucket. Withdrawn covers the student's withdrawal and a guardian's withdrawal. */
function categoryOf(c, now) {
  if (c.status === 'revoked' || (c.guardian && c.guardian.status === 'withdrawn')) return 'withdrawn';
  const s = deriveStatus(c, now);
  if (s === 'expired') return 'expired';
  if (s === 'rejected') return 'rejected';
  if (s === 'active') return 'verified';
  return 'pending';
}
const FILTERS = ['all', 'pending', 'verified', 'rejected', 'expired', 'withdrawn'];
const MAX_ROWS = 200;
const MAX_AUDIT_ROWS = 100;
const AUDIT_FIELDS = ['type', 'uid', 'courseId', 'atMs', 'by', 'method', 'evidenceRef', 'reason', 'ageBand', 'verifiedAgeBand', 'ran', 'reasonCode', 'consentsDeleted', 'auditEventsDeleted', 'policyVersion', 'lectureId', 'resultCount',
  'scopeKind', 'targetUid', 'filter', 'erased', 'closesAtMs', 'outcome', 'resultType', 'sessions', 'pointers', 'snapshots', 'auditRedacted', 'complete', 'found', 'completed', 'stillPending', 'engagementSessionsDeleted', 'entitlementsDeleted', 'days', 'expiresAtMs'];

const bad = (m) => new HttpError(400, 'invalid_request', m);
const readId = (body, key) => {
  const v = body[key];
  if (typeof v !== 'string' || !ID_RE.test(v)) throw bad(`${key} is not valid.`);
  return v;
};

function publicConsent(c, now = Date.now()) {
  if (!c) return { status: 'none' };
  return {
    status: deriveStatus(c, now),
    ageBand: c.ageBand,
    declaredAgeBand: c.declaredAgeBand || c.ageBand,
    ageVerified: c.ageVerified === true,
    guardianStatus: (c.guardian && c.guardian.status) || 'not_started',
    policyVersion: c.policyVersion,
    expiresAtMs: typeof c.expiresAtMs === 'number' ? c.expiresAtMs : null,
  };
}

const ADMIN_ACTIONS = ['admin_grant_entitlement', 'admin_revoke_entitlement', 'admin_erase_student_entitlements', 'admin_list_entitlements', 'admin_set_demo_lecture', 'admin_clear_demo_lecture', 'admin_verify_age', 'admin_verify_guardian', 'admin_withdraw_guardian', 'admin_list_consents', 'admin_list_audit', 'admin_retention_plan', 'admin_retention_run'];

/** A short human reason for an admin decision. Kept in the audit log only. No personal details should be typed here. */
function readReason(body) {
  const r = body.reason;
  if (typeof r !== 'string') throw bad('reason is required.');
  const t = r.trim();
  if (t.length < 3 || t.length > 200) throw bad('reason must be 3 to 200 characters.');
  if (/[\u0000-\u001f\u007f]/.test(t)) throw bad('reason must be plain text.');
  return t;
}

function createConsentHandler(deps) {
  const { verifyIdToken, db } = deps;
  // Admin actions may use a stricter check (for example one that also rejects revoked sessions).
  const verifyAdminToken = deps.verifyAdminToken || verifyIdToken;
  const now = deps.now || Date.now;
  const randomId = deps.randomId || (() => crypto.randomBytes(16).toString('hex'));
  const appCheck = deps.appCheck || (async () => ({ mode: 'off', result: 'skipped' }));
  const workflowVerified = deps.workflowVerified === undefined ? CONSENT_WORKFLOW_VERIFIED : deps.workflowVerified;
  const minorsPermitted = deps.minorsPermitted === undefined ? MINORS_TRACKING_PERMITTED : deps.minorsPermitted;
  const consentDays = deps.consentValidityDays || CONSENT_VALIDITY_DAYS;
  const guardianDays = deps.guardianValidityDays || GUARDIAN_VALIDITY_DAYS;
  const readPolicy = deps.retentionPolicy || (() => readRetentionPolicy(deps.env || process.env));

  const send = (res, status, body, headers = {}) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
    res.end(JSON.stringify(body));
  };
  const hits = new Map();
  const allow = (uid) => {
    const t = now();
    const recent = (hits.get(uid) || []).filter((x) => t - x < 60000);
    if (recent.length >= MAX_CALLS_PER_MINUTE) return false;
    recent.push(t);
    hits.set(uid, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (t - v[v.length - 1] > 60000) hits.delete(k);
    return true;
  };

  async function audit(type, uid, courseId, extra = {}) {
    await db.collection(AUDIT).doc(randomId()).create({ type, uid, courseId, atMs: now(), policyVersion: POLICY_VERSION, ...extra });
  }
  const consentRef = (uid, courseId) => db.collection(CONSENTS).doc(consentId(uid, courseId));
  async function readConsent(uid, courseId) {
    const snap = await consentRef(uid, courseId).get();
    return snap.exists ? snap.data() : null;
  }
  const finish = (doc) => ({ ...doc, status: doc.status === 'revoked' ? 'revoked' : deriveStatus(doc, now()) });

  /**
   * Every change to a consent record goes through here: ONE transaction reads the CURRENT record, `decide(current)` builds
   * the new one from that fresh state (it may throw to refuse), and the record and its audit event are written together.
   * Two requests at the same moment (a withdrawal and an admin decision, say) can therefore never overwrite each other with
   * an out-of-date copy: the loser is retried against the winner's result. decide() must be free of side effects.
   */
  async function mutateConsent(uid, courseId, decide) {
    const ref = consentRef(uid, courseId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const r = decide(snap.exists ? snap.data() : null);
      if (r.doc) tx.set(ref, r.doc);
      if (r.audit) tx.create(db.collection(AUDIT).doc(randomId()), { type: r.audit.type, uid: r.audit.uid, courseId: r.audit.courseId, atMs: now(), policyVersion: POLICY_VERSION, ...(r.audit.extra || {}) });
      return r.out;
    });
  }

  // ---------- student actions ----------

  async function eligibility(user, body) {
    const lectureId = readId(body, 'lectureId');
    let context = null;
    try {
      context = await loadLectureContext(db, user.uid, lectureId);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 404) throw err;
    }
    // Free, unclassified, missing or unpublished: say only "not available". Nothing about consent is read or revealed.
    if (!context || context.monitoring.free) {
      return { ok: true, eligible: false, reasons: ['not_available'], monitoring: { allowed: false }, consent: { status: 'none' }, policyVersion: POLICY_VERSION };
    }
    const consent = await readConsent(user.uid, context.classId);
    const entitled = ent.isActiveEntitlement(await ent.readEntitlement(db, user.uid, context.classId), user.uid, context.classId, now());
    const verdict = evaluateTracking({ monitoring: context.monitoring, consent, entitled, workflowVerified, minorsPermitted, now: now() });
    return { ok: true, eligible: verdict.eligible, reasons: verdict.reasons, monitoring: { allowed: context.monitoring.allowed, source: context.monitoring.source }, consent: publicConsent(consent, now()), courseId: context.classId, policyVersion: POLICY_VERSION };
  }

  async function record(user, body) {
    const lectureId = readId(body, 'lectureId');
    const ageBand = body.ageBand;
    if (!AGE_BANDS.includes(ageBand)) throw bad('ageBand must be under13, 13to17 or 18plus.');
    if (body.studentAssent !== true) throw bad('studentAssent must be true to record consent.');
    if (body.policyVersion !== POLICY_VERSION) throw bad('policyVersion is out of date. Please reload the page.');
    const context = await loadLectureContext(db, user.uid, lectureId);
    // Consent is only ever recorded for a paid, published course whose monitoring is allowed.
    if (context.monitoring.free || !context.monitoring.allowed) throw new HttpError(403, 'tracking_not_available', 'Tracking is not available for this lecture.');
    // Paid access comes from a server-written entitlement, never from the student's own enrollment record.
    if (!ent.isActiveEntitlement(await ent.readEntitlement(db, user.uid, context.classId), user.uid, context.classId, now())) throw new HttpError(403, 'not_entitled', 'Your account does not have paid access to this feature.');
    const t = now();
    // An earlier withdrawal whose camera-tracking data is not fully deleted yet must finish first: new consent never
    // restarts tracking on top of data that is still being erased.
    const before = await readConsent(user.uid, context.classId);
    if (before && before.erasurePending === true) {
      const done = await eraseCourse(user.uid, context.classId);
      if (!done.complete) throw new HttpError(409, 'erasure_pending', 'Your earlier camera-tracking data is still being deleted. Please try again in a few minutes.');
    }
    const stored = await mutateConsent(user.uid, context.classId, (previous) => {
      // Decided on the FRESH record: a withdrawal that landed meanwhile is never overwritten by this request.
      if (previous && previous.erasurePending === true) throw new HttpError(409, 'erasure_pending', 'Your earlier camera-tracking data is still being deleted. Please try again in a few minutes.');
      // Verification survives a repeat "record" ONLY if nothing it vouched for has changed: same age band, same
      // policy version, and the consent was not withdrawn. Anything else starts again from "self-declared".
      const keep = previous && previous.status !== 'revoked' && previous.ageBand === ageBand && previous.policyVersion === POLICY_VERSION;
      const doc = {
        schemaVersion: 2,
        uid: user.uid, // from the verified token, never the body
        courseId: context.classId,
        ageBand,
        declaredAgeBand: ageBand, // what the student said; ageBand may later be replaced by a verified band
        ageVerified: keep ? previous.ageVerified === true : false, // the band is the student's own statement until an admin verifies it
        ageVerification: keep ? previous.ageVerification || null : null,
        studentAssent: true,
        // A student's own tick-box is NEVER guardian consent.
        guardian: keep && previous.guardian ? previous.guardian : { status: needsGuardian(ageBand) ? 'pending' : 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null },
        policyVersion: POLICY_VERSION,
        createdAtMs: previous ? previous.createdAtMs : t,
        updatedAtMs: t,
        revokedAtMs: null,
        expiresAtMs: t + consentDays * DAY_MS,
      };
      const out = finish({ ...doc, status: 'pending' });
      return { doc: out, out, audit: { type: 'consent_recorded', uid: user.uid, courseId: context.classId, extra: { ageBand } } };
    });
    return { ok: true, consent: publicConsent(stored, t) };
  }

  /**
   * Deletes the student's camera-tracking data for ONE course (nothing else: not the consent record, guardian evidence,
   * lecture watch time or the account). Never throws. The consent record carries erasurePending until verification passes.
   */
  async function eraseCourse(uid, courseId) {
    // The completion event is created inside the transaction that clears erasurePending (engagementData.js), so "deleted" and
    // its audit record exist together or not at all. If it fails the erasure stays pending and a retry finishes it.
    const completed = (counts) => ({
      id: randomId(),
      doc: { type: 'engagement_erased', uid: null, courseId: null, atMs: now(), policyVersion: POLICY_VERSION, sessions: counts.sessions, pointers: counts.pointers, snapshots: counts.snapshots, auditRedacted: counts.auditRedacted, complete: true },
    });
    const r = await runCourseErasure(db, { uid, courseId, consentDocId: consentId(uid, courseId), now: now(), audit: completed });
    if (!r.complete) {
      try { await audit('engagement_erasure_incomplete', null, null, { complete: false }); } catch (err) { /* a retry will not repeat deleted work */ }
    }
    return r;
  }
  const dataStatus = (r) => (r.complete ? 'deleted' : 'pending');

  async function revoke(user, body) {
    const courseId = readId(body, 'courseId');
    const t = now();
    // Eligibility turns off in this one write, and erasurePending closes the report gate at the same instant. Decided on the
    // FRESH record inside one transaction, together with its audit event.
    const outcome = await mutateConsent(user.uid, courseId, (existing) => {
      if (!existing) return { out: { kind: 'none' } };
      if (existing.status === 'revoked') return { out: { kind: existing.erasurePending === true ? 'retry' : 'idempotent', doc: existing } }; // nothing to write
      const doc = { ...existing, status: 'revoked', studentAssent: false, updatedAtMs: t, revokedAtMs: t, erasurePending: true };
      return { doc, out: { kind: 'revoked', doc }, audit: { type: 'consent_revoked', uid: user.uid, courseId } };
    });
    if (outcome.kind === 'none') return { ok: true, consent: { status: 'none' } };
    if (outcome.kind === 'idempotent') return { ok: true, consent: publicConsent(outcome.doc, now()) };
    const r = await eraseCourse(user.uid, courseId);
    return { ok: true, consent: publicConsent(outcome.doc, t), engagementData: dataStatus(r) };
  }

  // ---------- admin actions (signed admin claim; every one is audited) ----------

  // Reads and checks the REQUEST only. The consent record itself is read INSIDE the transaction (mutateConsent), so every
  // decision below is made on the current state, never on a copy that a student's withdrawal may have changed meanwhile.
  function readTarget(admin, body) {
    const targetUid = readId(body, 'targetUid');
    const courseId = readId(body, 'courseId');
    const evidenceRef = readId(body, 'evidenceRef'); // opaque id of an offline record; NO documents are uploaded or stored
    const reason = readReason(body);
    if (admin && targetUid === admin.uid) throw new HttpError(403, 'self_verification', 'You cannot verify your own consent. Ask another administrator.');
    const method = body.method === undefined ? 'admin_review' : body.method;
    if (!VERIFICATION_METHODS.includes(method)) throw bad('method is not an approved verification method.');
    return { targetUid, courseId, evidenceRef, reason, method };
  }
  const liveConsent = (c) => {
    if (!c) throw new HttpError(404, 'consent_not_found', 'There is no consent record for this student and course.');
    if (c.status === 'revoked') throw new HttpError(409, 'consent_revoked', 'This consent was withdrawn. The student must give it again first.');
    return c;
  };

  async function adminVerifyAge(admin, body) {
    const { targetUid, courseId, evidenceRef, reason, method } = readTarget(admin, body);
    const outcome = body.outcome === undefined ? 'verified' : body.outcome;
    if (!['verified', 'rejected'].includes(outcome)) throw bad('outcome must be verified or rejected.');
    const band = body.verifiedAgeBand;
    if (outcome === 'verified' && !AGE_BANDS.includes(band)) throw bad('verifiedAgeBand must be under13, 13to17 or 18plus.');
    const t = now();
    const stored = await mutateConsent(targetUid, courseId, (current) => {
      const c = liveConsent(current);
      let doc;
      if (outcome === 'rejected') {
        doc = { ...c, ageVerified: false, ageVerification: { status: 'rejected', method, verifiedAtMs: t }, updatedAtMs: t };
      } else {
        // The VERIFIED band replaces the self-declared one. If it still needs a guardian, a guardian verification
        // done for a different band is not carried over.
        const sameBand = band === c.ageBand;
        doc = {
          ...c,
          ageBand: band,
          ageVerified: true,
          ageVerification: { status: 'verified', method, verifiedAtMs: t },
          guardian: sameBand && c.guardian ? c.guardian : { status: needsGuardian(band) ? 'pending' : 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null },
          updatedAtMs: t,
        };
        if (!needsGuardian(band)) doc.guardian = { status: 'not_required', method: null, verifiedAtMs: null, expiresAtMs: null };
      }
      const out = finish(doc);
      return { doc: out, out, audit: { type: outcome === 'verified' ? 'age_verified' : 'age_rejected', uid: targetUid, courseId, extra: { by: admin.uid, method, evidenceRef, reason, verifiedAgeBand: outcome === 'verified' ? band : null } } };
    });
    return { ok: true, consent: publicConsent(stored, t) };
  }

  async function adminVerifyGuardian(admin, body) {
    const { targetUid, courseId, evidenceRef, reason, method } = readTarget(admin, body);
    const outcome = body.outcome === undefined ? 'verified' : body.outcome;
    if (!['verified', 'rejected'].includes(outcome)) throw bad('outcome must be verified or rejected.');
    const t = now();
    const stored = await mutateConsent(targetUid, courseId, (current) => {
      const c = liveConsent(current);
      if (!needsGuardian(c.ageBand)) throw new HttpError(409, 'guardian_not_required', 'This student is recorded as 18 or older, so no guardian is needed.');
      const guardian = outcome === 'verified'
        ? { status: 'verified', method, verifiedAtMs: t, expiresAtMs: t + guardianDays * DAY_MS }
        : { status: 'rejected', method, verifiedAtMs: null, expiresAtMs: null };
      const out = finish({ ...c, guardian, updatedAtMs: t });
      return { doc: out, out, audit: { type: outcome === 'verified' ? 'guardian_verified' : 'guardian_rejected', uid: targetUid, courseId, extra: { by: admin.uid, method, evidenceRef, reason } } };
    });
    return { ok: true, consent: publicConsent(stored, t) };
  }

  /** A guardian withdraws: the guardian has no account, so an administrator records it. Effect is immediate. */
  async function adminWithdrawGuardian(admin, body) {
    const targetUid = readId(body, 'targetUid');
    const courseId = readId(body, 'courseId');
    const evidenceRef = readId(body, 'evidenceRef');
    const reason = readReason(body);
    if (targetUid === admin.uid) throw new HttpError(403, 'self_verification', 'You cannot change your own consent. Ask another administrator.');
    const t = now();
    const stored = await mutateConsent(targetUid, courseId, (c) => {
      if (!c) throw new HttpError(404, 'consent_not_found', 'There is no consent record for this student and course.');
      // Decided on the fresh record: a withdrawal by the student that landed meanwhile stays (status revoked is kept by finish()).
      const out = finish({ ...c, guardian: { status: 'withdrawn', method: null, verifiedAtMs: null, expiresAtMs: null }, erasurePending: true, updatedAtMs: t });
      return { doc: out, out, audit: { type: 'guardian_withdrawn', uid: targetUid, courseId, extra: { by: admin.uid, evidenceRef, reason } } };
    });
    const r = await eraseCourse(targetUid, courseId); // the student's camera-tracking data for this course
    return { ok: true, consent: publicConsent(stored, t), engagementData: dataStatus(r) };
  }

  const publicPolicy = (p) => ({ consentRevokedDays: p.consentRevokedDays, consentExpiredDays: p.consentExpiredDays, consentUnverifiedDays: p.consentUnverifiedDays, auditDays: p.auditDays, engagementDays: p.engagementDays, entitlementDays: p.entitlementDays });

  async function adminRetention(admin, body, run) {
    const policy = readPolicy();
    const t = now();
    if (!run) {
      const p = await planCleanup(db, policy, t);
      // A dry run: counts and the configuration only. Nothing is deleted or written.
      return { ok: true, plan: { policyDefined: p.policyDefined, deletionEnabled: p.deletionEnabled, consents: p.consents.length, auditEvents: p.auditEvents.length, ...(p.engagementSessions ? { engagementSessions: p.engagementSessions.length } : {}), ...(p.entitlements ? { entitlements: p.entitlements.length } : {}) }, policy: publicPolicy(policy) };
    }
    const reason = readReason(body);
    const result = await runCleanup(db, policy, t, { confirm: body.confirm });
    await audit('retention_run', admin.uid, 'n_a', { reason, ran: result.ran, reasonCode: result.reason, consentsDeleted: result.counts.consents, auditEventsDeleted: result.counts.auditEvents, ...(result.counts.engagementSessions !== undefined ? { engagementSessionsDeleted: result.counts.engagementSessions } : {}), ...(result.counts.entitlements !== undefined ? { entitlementsDeleted: result.counts.entitlements } : {}) });
    return { ok: true, ...result };
  }

  // ---------- admin reading (server-enforced; the browser never reads these collections) ----------

  async function adminListConsents(admin, body) {
    const filter = body.filter === undefined ? 'all' : body.filter;
    if (!FILTERS.includes(filter)) throw bad(`filter must be one of ${FILTERS.join(', ')}.`);
    const reason = readReason(body); // looking at identifiable consent records needs a stated reason, and is recorded
    const t = now();
    const snap = await db.collection(CONSENTS).get();
    const rows = snap.docs.map((d) => ({ doc: d.data() })).filter((r) => r.doc && typeof r.doc === 'object').map(({ doc }) => {
      const category = categoryOf(doc, t);
      return {
        uid: doc.uid,
        courseId: doc.courseId,
        category,
        status: deriveStatus(doc, t),
        declaredAgeBand: doc.declaredAgeBand || doc.ageBand || null,
        verifiedAgeBand: doc.ageVerified === true ? doc.ageBand : null,
        ageVerified: doc.ageVerified === true,
        ageRejected: !!(doc.ageVerification && doc.ageVerification.status === 'rejected'),
        guardianStatus: (doc.guardian && doc.guardian.status) || 'not_started',
        consentExpiresAtMs: typeof doc.expiresAtMs === 'number' ? doc.expiresAtMs : null,
        guardianExpiresAtMs: doc.guardian && typeof doc.guardian.expiresAtMs === 'number' ? doc.guardian.expiresAtMs : null,
        revokedAtMs: typeof doc.revokedAtMs === 'number' ? doc.revokedAtMs : null,
        updatedAtMs: typeof doc.updatedAtMs === 'number' ? doc.updatedAtMs : null,
        policyVersion: doc.policyVersion || null,
      };
    });
    const counts = { all: rows.length, pending: 0, verified: 0, rejected: 0, expired: 0, withdrawn: 0 };
    rows.forEach((r) => { counts[r.category] += 1; });
    const shown = rows.filter((r) => filter === 'all' || r.category === filter).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
    // Recorded BEFORE anything is returned. If the event cannot be written the request fails and no data leaves.
    await audit('consent_list_viewed', null, null, { by: admin.uid, reason, scopeKind: 'consent_list', filter, resultCount: Math.min(shown.length, MAX_ROWS) });
    return { ok: true, filter, counts, rows: shown.slice(0, MAX_ROWS), truncated: shown.length > MAX_ROWS };
  }

  async function adminListAudit(admin, body) {
    const hasStudent = body.targetUid !== undefined || body.courseId !== undefined;
    const type = body.type;
    const reason = readReason(body); // reading the audit log needs a stated reason, and is itself recorded
    if (!hasStudent && type === undefined) throw bad('Give targetUid and courseId, or a type.');
    let query = db.collection(AUDIT);
    if (hasStudent) query = query.where('uid', '==', readId(body, 'targetUid')).where('courseId', '==', readId(body, 'courseId'));
    else {
      if (typeof type !== 'string' || !/^[a-z_]{1,40}$/.test(type)) throw bad('type is not valid.');
      // Individual tracking events (who tracked when) are not available here: admins see only the aggregate lecture report.
      if (TRACKING_EVENT_TYPES.includes(type)) throw new HttpError(400, 'type_not_available', 'Individual tracking events are not available. Use the aggregate lecture report.');
      query = query.where('type', '==', type);
    }
    const snap = await query.get();
    const events = snap.docs.filter((d) => !TRACKING_EVENT_TYPES.includes(d.data().type)).map((d) => {
      const e = d.data();
      const out = {};
      AUDIT_FIELDS.forEach((k) => { if (e[k] !== undefined) out[k] = e[k]; }); // an explicit list: nothing unexpected leaks
      return out;
    }).sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
    // The viewing event is written AFTER the query and BEFORE the answer: it never appears in the result it describes,
    // and if it cannot be written no data is returned. It records the admin, time, reason and exactly what was looked up.
    await audit('audit_log_viewed', null, hasStudent ? body.courseId : null, hasStudent
      ? { by: admin.uid, reason, scopeKind: 'student', targetUid: body.targetUid, resultCount: Math.min(events.length, MAX_AUDIT_ROWS) }
      : { by: admin.uid, reason, scopeKind: 'type', filter: type, resultCount: Math.min(events.length, MAX_AUDIT_ROWS) });
    return { ok: true, events: events.slice(0, MAX_AUDIT_ROWS), truncated: events.length > MAX_AUDIT_ROWS };
  }

  // ---------- paid access (entitlements) and the single free demo lecture ----------

  const faceTrackerCourses = deps.faceTrackerCourses || ent.FACE_TRACKER_COURSES;

  /**
   * The target of a grant must be a real, enabled Firebase Auth account. Anything else, including an Auth outage or a missing
   * lookup, REFUSES the grant (fail closed): a typo can no longer create an access record for an account that does not exist.
   */
  async function requireRealStudent(uid) {
    if (typeof deps.lookupUser !== 'function') throw new HttpError(503, 'not_configured', 'The account check is not configured, so access cannot be granted.');
    let account;
    try {
      account = await deps.lookupUser(uid);
    } catch (err) {
      const code = err && err.code;
      if (code === 'auth/user-not-found' || code === 'auth/invalid-uid') throw new HttpError(404, 'user_not_found', 'No student account with this ID exists.');
      throw new HttpError(503, 'auth_unavailable', 'The account could not be checked right now. Nothing was granted. Please try again.');
    }
    if (!account || account.uid !== uid) throw new HttpError(404, 'user_not_found', 'No student account with this ID exists.');
    if (account.disabled === true) throw new HttpError(409, 'user_disabled', 'This account is disabled, so access cannot be granted.');
  }

  /** Grants (or renews) paid access for one student in one launch course. Admin-only; audited; the student cannot do this. */
  async function adminGrantEntitlement(admin, body) {
    const targetUid = readId(body, 'targetUid');
    const courseId = readId(body, 'courseId');
    const reason = readReason(body);
    const days = body.days;
    if (!Number.isInteger(days) || days < 1 || days > ent.MAX_ENTITLEMENT_DAYS) throw bad(`days must be a whole number from 1 to ${ent.MAX_ENTITLEMENT_DAYS}.`);
    if (targetUid === admin.uid) throw new HttpError(403, 'self_grant', 'You cannot grant access to your own account. Ask another administrator.');
    if (!faceTrackerCourses.includes(courseId)) throw new HttpError(400, 'course_not_in_launch', 'Paid camera features are only available for the NEET course at launch.');
    const course = await db.collection('courses').doc(courseId).get();
    const c = course.exists ? course.data() : null;
    if (!c || c.status !== 'published' || c.free !== false) throw new HttpError(409, 'course_not_paid', 'The course must be published and classified as Paid first.');
    await requireRealStudent(targetUid);
    const t = now();
    const doc = { uid: targetUid, courseId, status: 'active', grantedBy: admin.uid, grantedAtMs: t, expiresAtMs: t + days * ent.DAY_MS, revokedAtMs: null, revokedBy: null };
    await db.runTransaction(async (tx) => {
      tx.set(db.collection(ent.ENTITLEMENTS).doc(ent.entitlementId(targetUid, courseId)), doc);
      tx.create(db.collection(AUDIT).doc(randomId()), { type: 'entitlement_granted', uid: targetUid, courseId, atMs: t, policyVersion: POLICY_VERSION, by: admin.uid, reason, days, expiresAtMs: doc.expiresAtMs });
    });
    return { ok: true, courseId, expiresAtMs: doc.expiresAtMs };
  }

  /** Ends paid access at once (the next protected request is refused). Admin-only; audited. */
  async function adminRevokeEntitlement(admin, body) {
    const targetUid = readId(body, 'targetUid');
    const courseId = readId(body, 'courseId');
    const reason = readReason(body);
    const t = now();
    await db.runTransaction(async (tx) => {
      const ref = db.collection(ent.ENTITLEMENTS).doc(ent.entitlementId(targetUid, courseId));
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpError(404, 'entitlement_not_found', 'There is no paid access record for this student and course.');
      tx.set(ref, { ...snap.data(), status: 'revoked', revokedAtMs: t, revokedBy: admin.uid });
      tx.create(db.collection(AUDIT).doc(randomId()), { type: 'entitlement_revoked', uid: targetUid, courseId, atMs: t, policyVersion: POLICY_VERSION, by: admin.uid, reason });
    });
    return { ok: true };
  }

  /**
   * Fail-closed check that a deletion request really exists. `evidenceRef` is a string an administrator types: by itself it proves
   * NOTHING. This repository has no store of verified deletion requests, so unless a trusted verifier is wired in
   * (`deps.verifyDeletionEvidence`, which production does NOT provide) the erasure is refused. The verifier must return exactly `true`.
   */
  async function requireVerifiedDeletionEvidence(evidenceRef, targetUid, adminUid) {
    if (typeof deps.verifyDeletionEvidence !== 'function') throw new HttpError(403, 'evidence_not_verifiable', 'Deletion is blocked: there is no trusted way yet to confirm that a verified deletion request exists.');
    let verdict;
    try {
      verdict = await deps.verifyDeletionEvidence({ evidenceRef, targetUid, adminUid });
    } catch (err) {
      throw new HttpError(503, 'evidence_check_unavailable', 'The deletion request could not be checked right now. Nothing was deleted.');
    }
    if (verdict !== true) throw new HttpError(403, 'evidence_not_verified', 'The deletion request could not be verified. Nothing was deleted.');
  }

  /**
   * Erases the PAID-ACCESS records of one student and reduces the entitlement audit events about them (see entitlement.js).
   * It is NOT a complete account deletion: Firebase Auth, consent records, watch time, notes and other collections are untouched.
   *
   * ALL of it happens in ONE transaction (delete the records, redact the audit events, write the per-request record and the
   * completion event). It either happens completely or not at all, so a failure can never leave identifying audit data behind
   * next to a deleted record, or the other way round; the request simply fails and can be repeated.
   * The per-request record (entitlementErasures/{evidenceRef}) holds a one-way hash of the uid, never the uid itself. It makes the
   * action idempotent (the same evidence for the same student is a no-op, so a repeat can never erase a newer grant) and stops one
   * evidence reference from being reused for a different student.
   */
  async function adminEraseStudentEntitlements(admin, body) {
    const targetUid = readId(body, 'targetUid');
    const evidenceRef = readId(body, 'evidenceRef');
    const reason = readReason(body);
    await requireVerifiedDeletionEvidence(evidenceRef, targetUid, admin.uid);
    const targetHash = crypto.createHash('sha256').update(targetUid).digest('hex');
    const markerRef = db.collection(ent.ERASURES).doc(evidenceRef);
    return db.runTransaction(async (tx) => {
      // All reads first.
      const marker = await tx.get(markerRef);
      if (marker.exists) {
        const m = marker.data();
        if (m.targetHash !== targetHash) throw new HttpError(409, 'evidence_reused', 'This evidence reference was already used for a different student. Nothing was deleted.');
        return { ok: true, alreadyCompleted: true, entitlementsDeleted: m.entitlementsDeleted, auditRedacted: m.auditRedacted, scope: 'paid_access_records_only' };
      }
      const records = await tx.get(db.collection(ent.ENTITLEMENTS).where('uid', '==', targetUid));
      const events = await tx.get(db.collection(AUDIT).where('uid', '==', targetUid));
      const toRedact = events.docs.filter((d) => ent.ENTITLEMENT_AUDIT_TYPES.includes(d.data().type)); // consent and other events keep their own rules
      if (records.docs.length + toRedact.length > ent.MAX_ATOMIC_DOCS) throw new HttpError(409, 'too_large_for_one_step', 'This student has too many records to erase in one safe step. Nothing was deleted.');
      // Then all writes.
      records.docs.forEach((d) => tx.delete(db.collection(ent.ENTITLEMENTS).doc(d.id)));
      toRedact.forEach((d) => tx.set(db.collection(AUDIT).doc(d.id), ent.redactEntitlementEvent(d.data())));
      const t = now();
      tx.set(markerRef, { targetHash, completedAtMs: t, by: admin.uid, entitlementsDeleted: records.docs.length, auditRedacted: toRedact.length });
      tx.create(db.collection(AUDIT).doc(randomId()), { type: 'entitlement_erased', uid: null, courseId: null, atMs: t, policyVersion: POLICY_VERSION, by: admin.uid, reason, evidenceRef, entitlementsDeleted: records.docs.length, auditRedacted: toRedact.length });
      return { ok: true, alreadyCompleted: false, entitlementsDeleted: records.docs.length, auditRedacted: toRedact.length, scope: 'paid_access_records_only' };
    });
  }

  async function adminListEntitlements(admin, body) {
    const reason = readReason(body);
    const t = now();
    const snap = await db.collection(ent.ENTITLEMENTS).get();
    const rows = snap.docs.map((d) => d.data()).filter((x) => x && typeof x === 'object').map((x) => ({
      uid: x.uid,
      courseId: x.courseId,
      status: x.status === 'active' && typeof x.expiresAtMs === 'number' && x.expiresAtMs > t ? 'active' : x.status === 'revoked' ? 'revoked' : 'expired',
      expiresAtMs: typeof x.expiresAtMs === 'number' ? x.expiresAtMs : null,
      grantedAtMs: typeof x.grantedAtMs === 'number' ? x.grantedAtMs : null,
    })).sort((a, b) => (b.grantedAtMs || 0) - (a.grantedAtMs || 0));
    await audit('entitlement_list_viewed', null, null, { by: admin.uid, reason, scopeKind: 'entitlement_list', resultCount: Math.min(rows.length, MAX_ROWS) });
    return { ok: true, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
  }

  // The single free demo lecture. It only lets the page show a clearly labelled, camera-free explanation. It never starts
  // tracking, never stores anything about the student, and is not attendance. Removing the designation ends it at once.
  const DEMO_REF = () => db.collection(ent.SETTINGS).doc('demo');

  async function adminSetDemoLecture(admin, body) {
    const lectureId = readId(body, 'lectureId');
    const reason = readReason(body);
    const lecture = await db.collection('lectures').doc(lectureId).get();
    if (!lecture.exists || lecture.data().status !== 'published') throw new HttpError(409, 'lecture_not_published', 'The demo lecture must be a published lecture.');
    const t = now();
    await db.runTransaction(async (tx) => {
      tx.set(DEMO_REF(), { lectureId, setBy: admin.uid, setAtMs: t }); // one document: choosing a new lecture replaces the old one
      tx.create(db.collection(AUDIT).doc(randomId()), { type: 'demo_lecture_set', uid: null, courseId: null, atMs: t, policyVersion: POLICY_VERSION, by: admin.uid, reason, lectureId });
    });
    return { ok: true, lectureId };
  }

  async function adminClearDemoLecture(admin, body) {
    const reason = readReason(body);
    const t = now();
    await db.runTransaction(async (tx) => {
      tx.delete(DEMO_REF());
      tx.create(db.collection(AUDIT).doc(randomId()), { type: 'demo_lecture_cleared', uid: null, courseId: null, atMs: t, policyVersion: POLICY_VERSION, by: admin.uid, reason });
    });
    return { ok: true };
  }

  /** Is THIS lecture the designated demo? Nothing about the student is read or written. The lecture must still be published. */
  async function demoStatus(user, body) {
    const lectureId = readId(body, 'lectureId');
    const snap = await DEMO_REF().get();
    if (!snap.exists || snap.data().lectureId !== lectureId) return { ok: true, demo: false };
    const lecture = await db.collection('lectures').doc(lectureId).get();
    if (!lecture.exists || lecture.data().status !== 'published') return { ok: true, demo: false };
    return { ok: true, demo: true, label: 'Demonstration only. No camera is used and nothing is recorded or counted as attendance.' };
  }

  return async function consentHandler(req, res) {
    try {
      if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.', code: 'method_not_allowed' }, { Allow: 'POST' });
      await appCheck(req, 'consent');
      let body = req.body;
      if (Buffer.isBuffer(body)) body = body.toString('utf8');
      let parseError = null;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) { parseError = 'Request body must be valid JSON.'; }
      }
      const isAdminAction = !parseError && body && typeof body === 'object' && ADMIN_ACTIONS.includes(body.action);
      // Authentication comes first, whatever the body says. Admin actions need the signed admin claim.
      const user = isAdminAction ? await requireAdmin(req, verifyAdminToken) : await authenticate(req, verifyIdToken, 'consent settings');
      if (!allow(user.uid)) throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment.', { 'Retry-After': '30' });
      if (parseError) throw bad(parseError);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object.');
      switch (body.action) {
        case 'eligibility': return send(res, 200, await eligibility(user, body));
        case 'record': return send(res, 200, await record(user, body));
        case 'revoke': return send(res, 200, await revoke(user, body));
        case 'demo_status': return send(res, 200, await demoStatus(user, body));
        case 'admin_grant_entitlement': return send(res, 200, await adminGrantEntitlement(user, body));
        case 'admin_revoke_entitlement': return send(res, 200, await adminRevokeEntitlement(user, body));
        case 'admin_erase_student_entitlements': return send(res, 200, await adminEraseStudentEntitlements(user, body));
        case 'admin_list_entitlements': return send(res, 200, await adminListEntitlements(user, body));
        case 'admin_set_demo_lecture': return send(res, 200, await adminSetDemoLecture(user, body));
        case 'admin_clear_demo_lecture': return send(res, 200, await adminClearDemoLecture(user, body));
        case 'admin_verify_age': return send(res, 200, await adminVerifyAge(user, body));
        case 'admin_verify_guardian': return send(res, 200, await adminVerifyGuardian(user, body));
        case 'admin_withdraw_guardian': return send(res, 200, await adminWithdrawGuardian(user, body));
        case 'admin_list_consents': return send(res, 200, await adminListConsents(user, body));
        case 'admin_list_audit': return send(res, 200, await adminListAudit(user, body));
        case 'admin_retention_plan': return send(res, 200, await adminRetention(user, body, false));
        case 'admin_retention_run': return send(res, 200, await adminRetention(user, body, true));
        default: throw bad('Unknown action.');
      }
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message, code: err.code }, err.headers);
      console.error('[consent] unexpected error:', (err && (err.code || err.name)) || 'unknown'); // never the message: it can contain document paths with student ids
      return send(res, 500, { error: 'Something went wrong. Please try again.', code: 'internal_error' });
    }
  };
}

module.exports = {
  createConsentHandler, evaluateTracking, needsGuardian, consentId, deriveStatus, categoryOf, publicConsent, FILTERS,
  CONSENTS, AUDIT, AGE_BANDS, POLICY_VERSION, MINORS_TRACKING_PERMITTED, VERIFICATION_METHODS, CONSENT_VALIDITY_DAYS, GUARDIAN_VALIDITY_DAYS,
};
