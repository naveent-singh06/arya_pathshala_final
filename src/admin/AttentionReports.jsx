import React, { useState } from 'react';
import { auth } from '../components/Login/firebase';
import { createEngagementClient } from '../engagement/faceTracker/engagementClient';
import ReportView from '../engagement/faceTracker/ReportView';

// Admin: the monitoring WINDOW for one lecture and its ONE aggregate snapshot (only after the window closed, only for
// at least 5 distinct students). No student names, ids, sessions, ranking or scores. Every view is recorded by the server
// together with the reason typed here. The window can only be shortened or closed, never extended or reopened.
const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));

const ERRORS = {
  window_not_set: 'No tracking window has been set for this lecture, so there is no report.',
  window_open: 'The window is still open. A report is available only after it closes.',
  report_unavailable: 'This report is temporarily unavailable.',
  finalizing: 'The window is still being closed. Try again in a moment.',
  window_in_past: 'The closing time must be in the future.',
  window_too_far: 'The closing time is too far ahead. Please check the date.',
  window_closed: 'This window is closed and cannot be changed or reopened.',
  window_extension_not_allowed: 'An open window can only be shortened or closed, never extended.',
  rate_limited: 'Too many requests. Please wait a moment.',
};
const when = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { timeZoneName: 'short' }) : '-');

export default function AttentionReportsAdmin({ makeClient = createEngagementClient }) {
  const [lectureId, setLectureId] = useState('');
  const [reason, setReason] = useState('');
  const [closesAt, setClosesAt] = useState(''); // empty on purpose: there is no default closing time
  const [win, setWin] = useState(null);
  const [report, setReport] = useState(null);
  const [msg, setMsg] = useState(null);
  const client = () => makeClient({ getToken });
  const fail = (r) => (ERRORS[r.body && r.body.code] || (r.status === 403 ? 'Not allowed.' : r.status === 400 ? 'Check the lecture id and that a reason is given.' : 'That did not work right now. Please try again.'));
  const id = lectureId.trim();

  async function loadWindow() {
    setMsg(null); setReport(null);
    const r = await client().adminWindow(id);
    if (r.ok) setWin(r.body); else { setWin(null); setMsg(fail(r)); }
  }
  async function saveWindow(e) {
    e.preventDefault();
    setMsg(null);
    const ms = new Date(closesAt).getTime();
    if (!Number.isFinite(ms)) { setMsg('Choose a closing date and time.'); return; }
    const r = await client().adminSetWindow(id, ms, reason.trim());
    if (r.ok) setWin(r.body); else setMsg(fail(r));
  }
  async function closeNow() {
    setMsg(null);
    const r = await client().adminCloseWindow(id, reason.trim());
    if (r.ok) setWin(r.body); else setMsg(fail(r));
  }
  async function showReport() {
    setMsg(null); setReport(null);
    const r = await client().adminReports(id, reason.trim());
    if (r.ok) setReport(r.body); else setMsg(fail(r));
  }

  const ready = id.length > 0;
  const hasReason = reason.trim().length > 0;
  return (
    <div className="ap-stack" style={{ gap: 16 }}>
      <header className="ap-pagehead"><div><h1>Attention estimates</h1><p><strong>Approximate attention estimates.</strong> Camera-based presence estimates, shown only as a group summary after a lecture's window closes. Looking at the screen does not prove learning or attention. These numbers are not learning scores, grades, rankings, discipline indicators or verified attendance, and must not be used as any of these. They do not name or identify any student, and no camera pictures or video are stored.</p></div></header>
      <label>Lecture id
        <input value={lectureId} onChange={(e) => setLectureId(e.target.value)} maxLength={120} />
      </label>
      <label>Reason (recorded in the audit log)
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </label>
      <div><button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" disabled={!ready} onClick={loadWindow}>Check window</button></div>
      {msg && <p role="alert">{msg}</p>}
      {win && (
        <section aria-label="Monitoring window" className="ap-stack" style={{ gap: 8 }}>
          <h2>Monitoring window</h2>
          {win.state === 'none' && <p>No window is set. Nothing is tracked for this lecture.</p>}
          {win.state === 'open' && <p>Open. Closes {when(win.closesAtMs)}.</p>}
          {win.state === 'closed' && <p>Closed {when(win.closedAtMs)}. It cannot be reopened.</p>}
          {win.state !== 'closed' && (
            <form onSubmit={saveWindow} className="ft-form">
              <label>{win.state === 'none' ? 'Closing time (your local time zone)' : 'Shorten closing time (your local time zone)'}
                <input type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
              </label>
              <button type="submit" className="ap-btn ap-btn--sm ap-btn--primary" disabled={!closesAt || !hasReason}>{win.state === 'none' ? 'Set window' : 'Shorten window'}</button>
              <p className="ap-muted">You choose the closing time; there is no default. It can only be shortened or closed, never extended.</p>
            </form>
          )}
          {win.state === 'open' && <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" disabled={!hasReason} onClick={() => { if (window.confirm('Close this window now? Tracking stops for everyone and it cannot be reopened.')) closeNow(); }}>Close now</button>}
          {win.state === 'closed' && <button type="button" className="ap-btn ap-btn--sm ap-btn--primary" disabled={!hasReason} onClick={showReport}>Show combined report</button>}
        </section>
      )}
      {report && report.available === false && <p role="status">Not enough students took part to show a summary (at least {report.minStudents} are needed). Nothing is shown, to protect privacy.</p>}
      {report && report.available === true && (
        <>
          <p className="ap-muted">{report.snapshot.distinctStudents} students. {report.snapshot.participationNote}</p>
          <ReportView report={{ ...report.snapshot, startedAtMs: 0 }} heading="Combined summary for this lecture" />
        </>
      )}
    </div>
  );
}
