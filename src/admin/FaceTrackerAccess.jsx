import React, { useCallback, useState } from 'react';
import { Field, Notice } from './ui';

// Paid NEET access (admin-granted) and the single free demo lecture. Admin-only: the page sits inside AdminLayout and the
// SERVER re-checks the signed admin claim on every call. Nothing here turns a camera on or processes a payment: granting
// access records an administrator's decision after the fee was checked offline.

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const COURSE = 'neet'; // launch scope; Class 9 and Class 10 are a later phase and the server refuses them
const date = (ms) => (typeof ms === 'number' ? new Date(ms).toLocaleDateString() : '-');

export default function FaceTrackerAccess({ client }) {
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uid, setUid] = useState('');
  const [days, setDays] = useState('30');
  const [reason, setReason] = useState('');
  const [lectureId, setLectureId] = useState('');

  const reasonOk = reason.trim().length >= 3;
  const run = useCallback(async (fn, okText) => {
    setBusy(true);
    setMsg(null);
    const r = await fn();
    setBusy(false);
    setMsg(r.ok ? { kind: 'ok', text: okText } : { kind: 'error', text: r.error || 'The request failed.' });
    return r;
  }, []);

  const load = () => run(async () => {
    const r = await client.listEntitlements(reason.trim());
    if (r.ok) setRows(r.rows);
    return r;
  }, 'List loaded. Viewing it was recorded in the audit history.');

  const grant = async () => {
    const r = await run(() => client.grantEntitlement({ targetUid: uid.trim(), courseId: COURSE, days: Number(days), reason: reason.trim() }), 'Paid access saved and recorded in the audit history.');
    if (r.ok) { setUid(''); setRows(null); }
  };
  const revoke = async (row) => {
    const r = await run(() => client.revokeEntitlement({ targetUid: row.uid, courseId: row.courseId, reason: reason.trim() }), 'Paid access ended. The student loses it on the next request.');
    if (r.ok) setRows((list) => (list || []).map((x) => (x.uid === row.uid && x.courseId === row.courseId ? { ...x, status: 'revoked' } : x)));
  };

  return (
    <section className="ap-card ap-panel ap-stack" aria-label="Paid access and demo lecture" style={{ gap: 12 }}>
      <h2>Paid NEET access and demo lecture</h2>
      <Notice kind="info">Camera features are for paid NEET students only. A student's own batch joining is not proof of payment, so access here is granted by an administrator after the fee is checked offline, and it expires. Nothing on this panel turns a camera on.</Notice>
      <Field id="fta-reason" label="Audit note for paid access and demo" required help="3 to 200 characters. Kept in the audit history. No personal details.">
        <input id="fta-reason" className="ap-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      </Field>

      <h3>Grant or renew paid access (NEET)</h3>
      <div className="adm-filters">
        <Field id="fta-uid" label="Student account ID" required>
          <input id="fta-uid" className="ap-input" value={uid} maxLength={100} onChange={(e) => setUid(e.target.value)} />
        </Field>
        <Field id="fta-days" label="Days of access" required help="1 to 400.">
          <input id="fta-days" className="ap-input" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" disabled={busy || !reasonOk || !ID_RE.test(uid.trim()) || !/^\d{1,3}$/.test(days)} onClick={grant}>Grant access</button>
      </div>

      <h3>Who has paid access</h3>
      <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" style={{ justifySelf: 'start' }} disabled={busy || !reasonOk} onClick={load}>Show list</button>
      {rows && rows.length === 0 && <p className="ap-muted">Nobody has been given paid access yet.</p>}
      {rows && rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="adm-table">
            <thead><tr><th scope="col">Student ID</th><th scope="col">Course</th><th scope="col">Status</th><th scope="col">Expires</th><th scope="col"><span className="ap-sr-only">Action</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.uid}_${r.courseId}`}>
                  <th scope="row">{r.uid}</th><td>{r.courseId}</td><td>{r.status}</td><td>{date(r.expiresAtMs)}</td>
                  <td>{r.status === 'active' && <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" disabled={busy || !reasonOk} onClick={() => revoke(r)} aria-label={`Revoke access for ${r.uid}`}>Revoke</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Notice kind="info">Erasing a student's paid-access records after an account-deletion request is blocked, so there is no erase button here. It needs an independent, trusted way to verify the request, and none exists yet. An evidence reference typed by an administrator is not verification. Revoking access above ends it immediately but keeps the record.</Notice>

      <h3>Free demo lecture (exactly one)</h3>
      <p className="ap-muted">Students see a labelled, camera-free demonstration notice on this one lecture only. It gives no paid access, records nothing and is not attendance. Choosing another lecture replaces it; removing it stops it at once.</p>
      <div className="adm-filters">
        <Field id="fta-lecture" label="Lecture ID" required>
          <input id="fta-lecture" className="ap-input" value={lectureId} maxLength={100} onChange={(e) => setLectureId(e.target.value)} />
        </Field>
        <button type="button" className="ap-btn ap-btn--primary ap-btn--sm" disabled={busy || !reasonOk || !ID_RE.test(lectureId.trim())} onClick={() => run(() => client.setDemoLecture({ lectureId: lectureId.trim(), reason: reason.trim() }), 'Demo lecture set.')}>Set demo lecture</button>
        <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" disabled={busy || !reasonOk} onClick={() => run(() => client.clearDemoLecture({ reason: reason.trim() }), 'Demo lecture removed. The demo notice is gone for everyone.')}>Remove demo lecture</button>
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </section>
  );
}
