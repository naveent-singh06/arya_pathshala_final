import React, { useState } from 'react';
import { auth } from '../components/Login/firebase';
import { createProgressClient, formatDuration } from '../engagement/progressClient';

// Admin: verified video watch progress, per student and per lecture. It uses watch evidence only; camera data is
// separate and never appears here. The SERVER checks the signed admin claim on every call (hiding this page from
// students is a convenience, not the protection). Individual student records are shown for one course or lecture at a time.
const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));
const when = (ms) => (ms ? new Date(ms).toLocaleString() : '-');

export default function WatchProgressAdmin({ makeClient = createProgressClient }) {
  const [courseId, setCourseId] = useState('');
  const [lectureId, setLectureId] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState({ idle: true });

  async function load(e) {
    if (e) e.preventDefault();
    if (!courseId.trim() && !lectureId.trim()) { setState({ error: 'Enter a course id or a lecture id.' }); return; }
    const why = reason.trim();
    if (why.length < 3 || why.length > 200) { setState({ error: 'Give a reason of 3 to 200 characters. It is kept in the audit log, so do not type student details.' }); return; }
    setState({ loading: true });
    const r = await makeClient({ getToken }).adminProgress({ courseId: courseId.trim(), lectureId: lectureId.trim(), reason: why });
    if (r.ok) setState({ items: r.body.items || [], aggregates: r.body.aggregates || [], truncated: !!r.body.truncated });
    else setState({ error: r.status === 403 ? 'Administrator access is required.' : r.status === 400 ? 'Check the course or lecture id and the reason.' : 'Could not load the report right now. Please try again.' });
  }

  return (
    <main className="ap-stack" style={{ gap: 16 }}>
      <h1>Lecture watch progress</h1>
      <p className="ap-muted">Verified by the server from real playback: a lecture is completed only after at least 90% of it was actually watched. Skipping to the end does not count. This is video progress only; camera estimates are on a separate page. Choose a course or a lecture below. Every view is recorded in the audit log: who looked, why, which course or lecture and how many records, never camera data.</p>
      <form onSubmit={load} className="ap-stack" style={{ gap: 8, maxWidth: 420 }}>
        <label>Course id<input value={courseId} onChange={(e) => setCourseId(e.target.value)} /></label>
        <label>Lecture id (or this instead of a course)<input value={lectureId} onChange={(e) => setLectureId(e.target.value)} /></label>
        <label>Reason for viewing student records (kept in the audit log)<input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit" className="ap-btn ap-btn--primary" disabled={state.loading}>Show progress</button>
      </form>
      {state.loading && <p>Loading…</p>}
      {state.error && <p role="alert">{state.error}</p>}
      {state.items && state.items.length === 0 && <p role="status">No watch progress recorded for this selection yet.</p>}
      {state.items && state.items.length > 0 && (
        <>
          {state.truncated && <p role="status">Showing the first 200 records. Narrow the selection to see the rest.</p>}
          <h2>By lecture</h2>
          <div style={{ overflowX: 'auto' }}>
            <table className="ap-table" aria-label="Progress by lecture">
              <thead><tr><th>Lecture</th><th>Course</th><th>Students</th><th>Completed</th><th>Average watched</th><th>Total watch time</th></tr></thead>
              <tbody>
                {state.aggregates.map((a) => (
                  <tr key={a.lectureId}><td>{a.lectureTitle}</td><td>{a.courseName}</td><td>{a.students}</td><td>{a.completed}</td><td>{a.averagePercent === null ? '-' : `${a.averagePercent}%`}{a.withoutDuration ? ` (${a.withoutDuration} without a duration)` : ''}</td><td>{formatDuration(a.watchedSeconds)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2>By student</h2>
          <div style={{ overflowX: 'auto' }}>
            <table className="ap-table" aria-label="Progress by student">
              <thead><tr><th>Student</th><th>Course</th><th>Batch</th><th>Lecture</th><th>Watched</th><th>Watch time</th><th>Status</th><th>Last watched</th></tr></thead>
              <tbody>
                {state.items.map((i) => (
                  <tr key={`${i.studentName}-${i.lectureId}-${i.lastWatchedAtMs}`}>
                    <td>{i.studentName}</td><td>{i.courseName}</td><td>{i.batchNames.length ? i.batchNames.join(', ') : '-'}</td><td>{i.lectureTitle}</td>
                    <td>{typeof i.percent === 'number' ? `${i.percent}%` : '-'}</td><td>{formatDuration(i.watchedSeconds)}</td><td>{i.completed ? 'Completed' : i.completionStatus === 'duration_not_configured' ? 'Duration not set (cannot complete)' : 'In progress'}</td><td>{when(i.lastWatchedAtMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}
