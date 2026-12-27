import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { auth } from '../components/Login/firebase';
import { createComplianceClient } from './complianceApi';
import { ConfirmDialog, Field, Notice } from './ui';
import FaceTrackerAccess from './FaceTrackerAccess';

// Compliance management for Face Tracker consent. Admin-only: the page sits inside AdminLayout and every action is
// re-checked by the server. Wording is DRAFT. Nothing here turns a camera on, and nothing here decides a legal question.

const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));
const FILTERS = [
  ['all', 'All'], ['pending', 'Pending verification'], ['verified', 'Verified'], ['rejected', 'Rejected'], ['expired', 'Expired'], ['withdrawn', 'Withdrawn'],
];
const BANDS = { under13: 'Under 13', '13to17': '13 to 17', '18plus': '18 or older' };
const GUARDIAN = { not_started: 'Not started', not_required: 'Not needed', pending: 'Waiting', verified: 'Verified', rejected: 'Rejected', withdrawn: 'Withdrawn' };
const CATEGORY = { pending: 'Pending', verified: 'Verified', rejected: 'Rejected', expired: 'Expired', withdrawn: 'Withdrawn' };
const EVENT = {
  consent_recorded: 'Consent recorded', consent_revoked: 'Consent withdrawn by student', age_verified: 'Age verified', age_rejected: 'Age rejected',
  guardian_verified: 'Guardian verified', guardian_rejected: 'Guardian rejected', guardian_withdrawn: 'Guardian withdrew', retention_run: 'Retention run',
};
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const date = (ms) => (typeof ms === 'number' ? new Date(ms).toLocaleDateString() : '-');
const dateTime = (ms) => (typeof ms === 'number' ? new Date(ms).toLocaleString() : '-');

function History({ events }) {
  if (!events) return <p className="ap-muted">Loading history…</p>;
  if (!events.length) return <p className="ap-muted">No history yet.</p>;
  return (
    <ol className="cmp-history" aria-label="Audit history">
      {events.map((e, i) => (
        <li key={`${e.type}-${e.atMs}-${i}`}>
          <strong>{EVENT[e.type] || e.type}</strong> <span className="ap-muted">{dateTime(e.atMs)}{e.by ? ` · by admin ${e.by}` : ''}</span>
          {e.method && <div className="ap-muted">Method: {e.method}</div>}
          {e.evidenceRef && <div className="ap-muted">Evidence reference: {e.evidenceRef}</div>}
          {e.reason && <div className="ap-muted">Reason: {e.reason}</div>}
        </li>
      ))}
    </ol>
  );
}

function Decision({ row, client, onDone }) {
  const [reason, setReason] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [band, setBand] = useState(row.declaredAgeBand || '18plus');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const ready = reason.trim().length >= 3 && ID_RE.test(evidenceRef);
  const minor = row.verifiedAgeBand ? row.verifiedAgeBand !== '18plus' : (row.declaredAgeBand || '') !== '18plus';
  const closed = row.category === 'withdrawn';

  async function act(kind, extra = {}) {
    setBusy(true);
    setMsg(null);
    const common = { targetUid: row.uid, courseId: row.courseId, reason: reason.trim(), evidenceRef, method: 'admin_review' };
    const call = { age: client.verifyAge, guardian: client.verifyGuardian, withdraw: client.withdrawGuardian }[kind];
    const r = await call({ ...common, ...extra });
    setBusy(false);
    if (r.ok) {
      setMsg({ kind: 'ok', text: 'Saved and recorded in the audit history.' });
      setReason('');
      setEvidenceRef('');
      onDone();
    } else setMsg({ kind: 'error', text: r.error });
  }

  return (
    <form className="cmp-decision" onSubmit={(e) => e.preventDefault()} aria-label="Record a decision">
      <h4>Record a decision</h4>
      <p className="ap-muted">Method: <strong>admin_review</strong> (an administrator checked offline). Do not type names, phone numbers or document numbers. Nothing is uploaded.</p>
      {closed && <Notice kind="info">This consent was withdrawn. The student must give it again before anything can be verified.</Notice>}
      <Field id="cmp-reason" label="Reason" required help="3 to 200 characters. Kept in the audit history.">
        <input id="cmp-reason" className="ap-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field id="cmp-evidence" label="Evidence reference" required help="An id of an offline record, for example a ticket number. Letters, numbers, - and _ only.">
        <input id="cmp-evidence" className="ap-input" value={evidenceRef} maxLength={100} onChange={(e) => setEvidenceRef(e.target.value)} />
      </Field>
      <Field id="cmp-band" label="Verified age band">
        <select id="cmp-band" className="ap-input" value={band} onChange={(e) => setBand(e.target.value)}>
          {Object.entries(BANDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <div className="ap-row ap-row--wrap">
        <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" disabled={!ready || busy || closed} onClick={() => act('age', { outcome: 'verified', verifiedAgeBand: band })}>Verify age</button>
        <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" disabled={!ready || busy || closed} onClick={() => act('age', { outcome: 'rejected' })}>Reject age</button>
        <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" disabled={!ready || busy || closed || !minor} onClick={() => act('guardian', { outcome: 'verified' })}>Verify guardian</button>
        <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" disabled={!ready || busy || closed || !minor} onClick={() => act('guardian', { outcome: 'rejected' })}>Reject guardian</button>
        <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" disabled={!ready || busy} onClick={() => act('withdraw')}>Record guardian withdrawal</button>
      </div>
      {!minor && <small className="ap-muted">Guardian actions apply only to students under 18.</small>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </form>
  );
}

function Retention({ client }) {
  const [state, setState] = useState({ loading: true });
  const [history, setHistory] = useState(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    const [p, h] = await Promise.all([client.retentionPlan(), client.audit({ type: 'retention_run' })]);
    setState(p.ok ? { loading: false, ...p } : { loading: false, error: p.error });
    setHistory(h.ok ? h.events : []);
  }, [client]);
  useEffect(() => { load(); }, [load]);

  const plan = state.plan;
  const canRun = !!plan && plan.policyDefined && plan.deletionEnabled && plan.consents + plan.auditEvents > 0;

  async function run() {
    if (reason.trim().length < 3) return setMsg({ kind: 'error', text: 'Please give a reason (3 to 200 characters).' });
    if (phrase !== 'DELETE') return setMsg({ kind: 'error', text: 'Type DELETE exactly to confirm.' });
    setBusy(true);
    const r = await client.retentionRun({ confirm: true, reason: reason.trim() });
    setBusy(false);
    setOpen(false);
    setReason('');
    setPhrase('');
    setMsg(r.ok ? { kind: r.ran ? 'ok' : 'info', text: r.ran ? `Deleted ${r.counts.consents} consent record(s) and ${r.counts.auditEvents} audit event(s).` : `Nothing was deleted (${r.reason}).` } : { kind: 'error', text: r.error });
    load();
  }

  return (
    <section className="ap-card ap-panel ap-stack" aria-label="Retention management" style={{ gap: 12 }}>
      <h2>Retention and deletion</h2>
      <Notice kind="info">Nothing is deleted automatically and nothing runs on a schedule. A deletion needs a retention period for that kind of record, deletion switched on by the site owner on the server, and your confirmation below. The periods are a decision for the school and its privacy lawyer.</Notice>
      {state.loading && <p className="ap-muted">Loading…</p>}
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {plan && (
        <>
          <table className="adm-table" aria-label="Retention configuration">
            <tbody>
              <tr><th scope="row">Consent withdrawn, keep for (days)</th><td>{state.policy.consentRevokedDays ?? 'Not set (kept)'}</td></tr>
              <tr><th scope="row">Consent expired, keep for (days)</th><td>{state.policy.consentExpiredDays ?? 'Not set (kept)'}</td></tr>
              <tr><th scope="row">Never verified, keep for (days)</th><td>{state.policy.consentUnverifiedDays ?? 'Not set (kept)'}</td></tr>
              <tr><th scope="row">Audit events, keep for (days)</th><td>{state.policy.auditDays ?? 'Not set (kept)'}</td></tr>
              <tr><th scope="row">Deletion switched on (server)</th><td>{plan.deletionEnabled ? 'Yes' : 'No (default)'}</td></tr>
            </tbody>
          </table>
          <p><strong>Dry-run preview:</strong> {plan.policyDefined ? `${plan.consents} consent record(s) and ${plan.auditEvents} audit event(s) would be deleted.` : 'No retention period is set, so nothing would be deleted.'}</p>
          <div className="ap-row ap-row--wrap">
            <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={load}>Refresh preview</button>
            <button type="button" className="ap-btn adm-btn-danger ap-btn--sm" disabled={!canRun} onClick={() => { setMsg(null); setOpen(true); }}>Run deletion…</button>
          </div>
          {!canRun && <small className="ap-muted">Deletion is unavailable: {!plan.policyDefined ? 'no retention period is set.' : !plan.deletionEnabled ? 'deletion is not switched on on the server.' : 'nothing is due for deletion.'}</small>}
        </>
      )}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <h3>Retention run history</h3>
      {history && history.length === 0 && <p className="ap-muted">No runs yet.</p>}
      {history && history.length > 0 && (
        <ul className="cmp-history" aria-label="Retention run history">
          {history.map((e, i) => (
            <li key={`${e.atMs}-${i}`}>{dateTime(e.atMs)}: {e.ran ? `deleted ${e.consentsDeleted} consent record(s), ${e.auditEventsDeleted} audit event(s)` : `not run (${e.reasonCode})`}{e.reason ? ` · Reason: ${e.reason}` : ''}</li>
          ))}
        </ul>
      )}
      {open && (
        <ConfirmDialog title="Delete records?" confirmLabel="Delete now" busy={busy} onConfirm={run} onCancel={() => setOpen(false)}>
          <p>This permanently deletes {plan.consents} consent record(s) and {plan.auditEvents} audit event(s) named by the dry run. It cannot be undone.</p>
          <Field id="cmp-run-reason" label="Reason" required><input id="cmp-run-reason" className="ap-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
          <Field id="cmp-run-phrase" label="Type DELETE to confirm" required><input id="cmp-run-phrase" className="ap-input" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" /></Field>
          {msg && msg.kind === 'error' && <small className="adm-err" role="alert">{msg.text}</small>}
        </ConfirmDialog>
      )}
    </section>
  );
}

// Looking at consent records and the audit log is itself recorded by the server together with the reason typed here.
export default function Compliance({ makeClient = createComplianceClient }) {
  const base = useMemo(() => makeClient({ getToken }), [makeClient]);
  const [draft, setDraft] = useState('');
  const [viewReason, setViewReason] = useState(null);
  const client = useMemo(() => (viewReason ? { ...base, list: (f) => base.list(f, viewReason), audit: (t) => base.audit(t, viewReason) } : null), [base, viewReason]);
  if (!client) {
    return (
      <div className="ap-stack" style={{ gap: 18 }}>
        <header className="ap-pagehead"><div><h1>Compliance management</h1><p>Consent and verification for the Face Tracker (not active).</p></div></header>
        <form className="ap-card ap-panel ap-stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (draft.trim().length >= 3) setViewReason(draft.trim()); }}>
          <p>Viewing consent records and the audit log is recorded (who, when, why). Please state why you are opening it.</p>
          <label htmlFor="cmp-view-reason">Reason for viewing</label>
          <input id="cmp-view-reason" className="ap-input" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} />
          <button type="submit" className="ap-btn ap-btn--primary ap-btn--sm" disabled={draft.trim().length < 3}>Open compliance records</button>
        </form>
      </div>
    );
  }
  return <ComplianceInner client={client} />;
}

function ComplianceInner({ client }) {
  const [filter, setFilter] = useState('all');
  const [data, setData] = useState({ loading: true });
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState(null);

  const load = useCallback(async (f) => {
    const r = await client.list(f);
    setData(r.ok ? { loading: false, ...r } : { loading: false, error: r.error });
  }, [client]);
  useEffect(() => { load(filter); }, [filter, load]);

  const loadHistory = useCallback(async (row) => {
    setHistory(null);
    const r = await client.audit({ targetUid: row.uid, courseId: row.courseId });
    setHistory(r.ok ? r.events : []);
  }, [client]);
  const pick = (row) => { setSelected(row); loadHistory(row); };
  const refreshAfterDecision = async () => {
    // Re-read from the server (never trust what the form thinks happened), including rows the current filter hides.
    const [, everything] = await Promise.all([load(filter), client.list('all')]);
    if (selected) {
      const fresh = everything.ok ? everything.rows.find((x) => x.uid === selected.uid && x.courseId === selected.courseId) : null;
      if (fresh) setSelected(fresh);
      await loadHistory(selected);
    }
  };
  const row = selected;

  return (
    <div className="ap-stack" style={{ gap: 18 }}>
      <header className="ap-pagehead"><div><h1>Compliance management</h1><p>Consent and verification for the Face Tracker (not active).</p></div></header>
      <Notice kind="info">DRAFT. Camera tracking is switched off for everyone and nothing on this page turns it on. This page does not decide any legal question and does not mean the school complies with any law: that needs a qualified privacy lawyer. Students appear by account ID only; this system stores no names, emails or documents.</Notice>

      <section className="ap-card ap-panel ap-stack" aria-label="Consent records" style={{ gap: 12 }}>
        <div className="adm-filters">
          <div className="adm-field">
            <label htmlFor="cmp-filter">Show</label>
            <select id="cmp-filter" className="ap-input" value={filter} onChange={(e) => { setFilter(e.target.value); setSelected(null); }}>
              {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}{data.counts ? ` (${data.counts[v]})` : ''}</option>)}
            </select>
          </div>
          <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={() => load(filter)}>Refresh</button>
        </div>
        {data.loading && <p className="ap-muted">Loading…</p>}
        {data.error && <Notice kind="error">{data.error}</Notice>}
        {data.rows && data.rows.length === 0 && <p className="ap-muted">No records match this filter.</p>}
        {data.rows && data.rows.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="adm-table">
              <thead><tr><th scope="col">Student ID</th><th scope="col">Course</th><th scope="col">Declared age</th><th scope="col">Verified age</th><th scope="col">Guardian</th><th scope="col">Consent expires</th><th scope="col">Status</th><th scope="col"><span className="ap-sr-only">Review</span></th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={`${r.uid}_${r.courseId}`}>
                    <th scope="row">{r.uid}</th>
                    <td>{r.courseId}</td>
                    <td>{BANDS[r.declaredAgeBand] || '-'}</td>
                    <td>{r.verifiedAgeBand ? BANDS[r.verifiedAgeBand] : r.ageRejected ? 'Rejected' : 'Not verified'}</td>
                    <td>{GUARDIAN[r.guardianStatus] || r.guardianStatus}{r.guardianExpiresAtMs ? ` (until ${date(r.guardianExpiresAtMs)})` : ''}</td>
                    <td>{date(r.consentExpiresAtMs)}</td>
                    <td><span className={`ap-badge cmp-badge cmp-badge--${r.category}`}>{CATEGORY[r.category]}</span>{r.revokedAtMs ? <small className="ap-muted"> withdrawn {date(r.revokedAtMs)}</small> : null}</td>
                    <td><button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={() => pick(r)} aria-label={`Review ${r.uid} ${r.courseId}`}>Review</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.truncated && <small className="ap-muted">Showing the 200 most recently changed records.</small>}
      </section>

      {row && (
        <section className="ap-card ap-panel ap-stack" aria-label="Selected record" style={{ gap: 12 }}>
          <h2>{row.uid} · {row.courseId}</h2>
          <h3>Audit history</h3>
          <History events={history} />
          <Decision row={row} client={client} onDone={refreshAfterDecision} />
        </section>
      )}

      <FaceTrackerAccess client={client} />

      <Retention client={client} />
    </div>
  );
}
