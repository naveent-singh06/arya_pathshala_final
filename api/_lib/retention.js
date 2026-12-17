'use strict';

// Retention and clean-up of consent and audit records.
//
// SAFE BY DEFAULT: nothing is ever deleted unless ALL of these are true:
//   1. a retention period (in days) is configured for that kind of record (environment variables below);
//   2. RETENTION_DELETION_ENABLED === 'true' on the server;
//   3. an administrator asks for the run AND confirms it ({ confirm: true }).
// There are NO default periods: the numbers are a decision for the school and its privacy lawyer
// (see docs/LEGAL_READINESS_CHECKLIST.md). Without them this module only reports (a dry run).
// It never touches lectureSessions, courses, students' accounts or anything outside consents/auditEvents and, only if
// RETENTION_ENGAGEMENT_DAYS is set, finished camera-engagement sessions. That variable is EMPTY and the period is PENDING
// LEGAL APPROVAL: no engagement period exists, none is suggested, and no record carries an expiry time.
// Nothing runs on a schedule; there is no cron.

const CONSENTS = 'consents'; // same names as consent.js (kept local so the two files do not require each other)
const AUDIT = 'auditEvents';
const ENGAGEMENT = 'engagementSessions';
const POINTERS = 'activeEngagement';
const ENTITLEMENTS = 'entitlements'; // paid-access records (see entitlement.js)

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DELETES_PER_RUN = 500;

const ENV_NAMES = {
  consentRevokedDays: 'RETENTION_CONSENT_REVOKED_DAYS', // after the student withdrew consent
  consentExpiredDays: 'RETENTION_CONSENT_EXPIRED_DAYS', // after consent expired
  consentUnverifiedDays: 'RETENTION_CONSENT_UNVERIFIED_DAYS', // age/guardian never verified, no update for this long
  auditDays: 'RETENTION_AUDIT_DAYS', // audit events older than this
  engagementDays: 'RETENTION_ENGAGEMENT_DAYS', // finished camera-engagement sessions older than this (PENDING LEGAL APPROVAL; unset)
  entitlementDays: 'RETENTION_ENTITLEMENT_DAYS', // paid-access records that are revoked or expired for longer than this (unset: PENDING DECISION)
};

const toDays = (v) => {
  const n = Number(String(v === undefined || v === null ? '' : v).trim());
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : null;
};

function readRetentionPolicy(env = process.env) {
  const policy = {};
  Object.entries(ENV_NAMES).forEach(([key, name]) => {
    policy[key] = toDays(env[name]);
  });
  policy.defined = Object.keys(ENV_NAMES).some((k) => policy[k] !== null);
  policy.deletionEnabled = String(env.RETENTION_DELETION_ENABLED || '').trim() === 'true';
  return policy;
}

const older = (ms, days, now) => typeof ms === 'number' && Number.isFinite(ms) && now - ms > days * DAY_MS;

function consentIsCandidate(c, policy, now) {
  if (!c) return false;
  if (policy.consentRevokedDays !== null && c.status === 'revoked' && older(c.revokedAtMs, policy.consentRevokedDays, now)) return true;
  if (policy.consentExpiredDays !== null && c.status !== 'revoked' && older(c.expiresAtMs, policy.consentExpiredDays, now)) return true;
  if (policy.consentUnverifiedDays !== null && c.status !== 'revoked' && c.ageVerified !== true && older(c.updatedAtMs, policy.consentUnverifiedDays, now)) return true;
  return false;
}

/** Dry run: which records WOULD be removed under the configured policy. Deletes nothing. */
async function planCleanup(db, policy, now) {
  const plan = { policyDefined: policy.defined, deletionEnabled: policy.deletionEnabled, consents: [], auditEvents: [] };
  if (!policy.defined) return plan; // no policy, no candidates
  const consents = await db.collection(CONSENTS).get();
  consents.docs.forEach((d) => {
    if (consentIsCandidate(d.data(), policy, now)) plan.consents.push(d.id);
  });
  if (policy.auditDays !== null) {
    const events = await db.collection(AUDIT).get();
    events.docs.forEach((d) => {
      if (older(d.data().atMs, policy.auditDays, now)) plan.auditEvents.push(d.id);
    });
  }
  if (typeof policy.engagementDays === 'number') {
    plan.engagementSessions = [];
    const sessions = await db.collection(ENGAGEMENT).get();
    sessions.docs.forEach((d) => {
      const x = d.data();
      if (x.status === 'ended' && older(x.endedAtMs, policy.engagementDays, now)) plan.engagementSessions.push(d.id);
    });
  }
  if (typeof policy.entitlementDays === 'number') {
    // Only records that are already OVER (revoked, or expired) and have been for longer than the period. An active
    // entitlement is never a candidate, whatever its age: this can never end someone's paid access.
    plan.entitlements = [];
    const rows = await db.collection(ENTITLEMENTS).get();
    rows.docs.forEach((d) => {
      const x = d.data() || {};
      const over = x.status === 'revoked' ? x.revokedAtMs : x.status === 'active' ? x.expiresAtMs : null;
      const ended = x.status === 'revoked' || (x.status === 'active' && typeof x.expiresAtMs === 'number' && x.expiresAtMs <= now);
      if (ended && older(over, policy.entitlementDays, now)) plan.entitlements.push(d.id);
    });
  }
  return plan;
}

/** Deletes the planned records, but only when the policy is defined, deletion is enabled and the admin confirmed. */
async function runCleanup(db, policy, now, { confirm } = {}) {
  const plan = await planCleanup(db, policy, now);
  // The engagement count appears only when an engagement period is configured, so nothing changes while it is unset.
  const counted = () => ({ consents: plan.consents.length, auditEvents: plan.auditEvents.length, ...(plan.engagementSessions ? { engagementSessions: plan.engagementSessions.length } : {}), ...(plan.entitlements ? { entitlements: plan.entitlements.length } : {}) });
  if (!policy.defined) return { ran: false, reason: 'no_policy', counts: { consents: 0, auditEvents: 0 } };
  if (!policy.deletionEnabled) return { ran: false, reason: 'deletion_disabled', counts: counted() };
  if (confirm !== true) return { ran: false, reason: 'not_confirmed', counts: counted() };
  let budget = MAX_DELETES_PER_RUN;
  const done = { consents: 0, auditEvents: 0, ...(plan.engagementSessions ? { engagementSessions: 0 } : {}), ...(plan.entitlements ? { entitlements: 0 } : {}) };
  for (const id of plan.consents) {
    if (budget <= 0) break;
    await db.collection(CONSENTS).doc(id).delete();
    done.consents += 1;
    budget -= 1;
  }
  for (const id of plan.auditEvents) {
    if (budget <= 0) break;
    await db.collection(AUDIT).doc(id).delete();
    done.auditEvents += 1;
    budget -= 1;
  }
  for (const id of plan.engagementSessions || []) {
    if (budget <= 0) break;
    await db.collection(ENGAGEMENT).doc(id).delete();
    const pointers = await db.collection(POINTERS).where('sessionId', '==', id).get();
    for (const p of pointers.docs) await db.collection(POINTERS).doc(p.id).delete();
    done.engagementSessions += 1;
    budget -= 1;
  }
  for (const id of plan.entitlements || []) {
    if (budget <= 0) break;
    await db.collection(ENTITLEMENTS).doc(id).delete();
    done.entitlements += 1;
    budget -= 1;
  }
  const planned = plan.consents.length + plan.auditEvents.length + (plan.engagementSessions ? plan.engagementSessions.length : 0) + (plan.entitlements ? plan.entitlements.length : 0);
  return { ran: true, reason: 'done', counts: done, truncated: planned > done.consents + done.auditEvents + (done.engagementSessions || 0) + (done.entitlements || 0) };
}

module.exports = { readRetentionPolicy, planCleanup, runCleanup, ENV_NAMES, MAX_DELETES_PER_RUN };
