import React, { useState } from 'react';
import { auth } from '../components/Login/firebase';
import { createProgressClient, formatDuration } from '../engagement/progressClient';

// Admin: video watch progress, per student and per lecture. It is based on playback the browser reports and the server checks; camera data is
// separate and never appears here. The SERVER checks the signed admin claim on every call (hiding this page from
// students is a convenience, not the protection). Individual student records are shown for one course or lecture at a time.
const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));
const when = (ms) => (ms ? new Date(ms).toLocaleString() : '-');

// Plain-language reasons for an empty report. The server sends codes computed from configuration and counts only.
export const DIAGNOSIS_TEXT = {
  no_session_exists: 'No watch session has been started for this selection. Either no student has opened it while signed in, or their browser did not reach the session service, or (when monitoring is switched on only for a batch) the students who watched are not enrolled in that batch.',
  monitoring_needs_enrolled_batch: 'Monitoring is switched on only through batches. A student is tracked only if they have joined such a batch; a student who has not joined it plays the video without tracking.',
  diagnostics_unavailable: 'The explanation could not be loaded just now. The report itself is correct and was recorded once in the audit log; try again later if you need the reasons.',
  sessions_without_progress: 'Sessions were started, but no progress was saved from them (for example the student closed the browser straight away, or the connection failed).',
  monitoring_disabled: 'Monitoring is switched off, so the student player does not start tracking. Switch it on for the lecture, a batch or the course.',
  monitoring_off_for_some_batches: 'Some batches have monitoring switched off. Students in those batches are not tracked (any "off" wins).',
  course_not_paid: 'The course is free or not yet classified as Paid, so no tracking is allowed.',
  course_not_published: 'The course is not published, or it does not exist.',
  lecture_not_found: 'No lecture with this id exists.',
  lecture_unpublished: 'The lecture is not published.',
  lecture_hierarchy_incomplete: 'The lecture has no valid class, subject, chapter or topic, so students cannot open it in the Study Hub.',
  lecture_parent_unpublished: 'The lecture\'s subject, chapter or topic is not published.',
  duration_missing: 'The lecture has no valid Duration (minutes:seconds). Progress can still be saved, but the lecture can never be marked completed.',
};
export function diagnosisLines(diagnostics) {
  const codes = diagnostics && Array.isArray(diagnostics.reasons) ? diagnostics.reasons : [];
  const lines = codes.map((c) => DIAGNOSIS_TEXT[c]).filter(Boolean);
  return lines.length ? lines : ['The reason could not be worked out from the settings. Check that the course is Paid, monitoring is on and the lecture is published.'];
}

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
    if (r.ok) setState({ items: r.body.items || [], aggregates: r.body.aggregates || [], truncated: !!r.body.truncated, diagnostics: r.body.diagnostics || null });
    else setState({ error: r.status === 403 ? 'Administrator access is required.' : r.status === 400 ? 'Check the course or lecture id and the reason.' : 'Could not load the report right now. Please try again.' });
  }

  return (
    <main className="ap-stack" style={{ gap: 16 }}>
      <h1>Lecture watch progress</h1>
      <p className="ap-muted">Progress is based on playback that the student's browser reports and the server checks for plausibility (time, speed and overlap limits). A lecture is marked completed when the reported playback covers at least 90% of the Duration entered for it; skipping to the end adds nothing. It is a progress indicator, not proof that anyone watched, learned or was present. This is video progress only; camera estimates are on a separate page. Choose a course or a lecture below. Every view is recorded in the audit log: who looked, why, which course or lecture and how many records, never camera data.</p>
      <form onSubmit={load} className="ap-stack" style={{ gap: 8, maxWidth: 420 }}>
        <label>Course id<input value={courseId} onChange={(e) => setCourseId(e.target.value)} /></label>
        <label>Lecture id (or this instead of a course)<input value={lectureId} onChange={(e) => setLectureId(e.target.value)} /></label>
        <label>Reason for viewing student records (kept in the audit log)<input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit" className="ap-btn ap-btn--primary" disabled={state.loading}>Show progress</button>
      </form>
      {state.loading && <p>Loading…</p>}
      {state.error && <p role="alert">{state.error}</p>}
      {state.items && state.items.length === 0 && (
        <section role="status" aria-label="Why there is no progress" className="ap-stack" style={{ gap: 6 }}>
          <p><strong>No watch progress recorded for this selection yet.</strong></p>
          <ul data-testid="wp-diagnostics">
            {diagnosisLines(state.diagnostics).map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="ap-muted">Paid entitlement is not needed for watch progress; it only matters for camera tracking. This page cannot see a request that never reached the server (for example a blocked browser). If students did watch, ask one what the status line under the video says.</p>
        </section>
      )}
      {state.items && state.items.length > 0 && (
        <>
          {state.truncated && <p role="status">Showing the first 200 records. Narrow the selection to see the rest.</p>}
          <h2>By lecture</h2>
          <div style={{ overflowX: 'auto' }}>
            <table className="ap-table" aria-label="Progress by lecture">
              <thead><tr><th>Lecture</th><th>Course</th><th>Students</th><th>Completed</th><th>Average watched</th><th>Total watch time</th></tr></thead>
              <tbody>
                {state.aggregates.map((a) => (
                  <tr key={a.lectureId}><td>{a.lectureTitle}</td><td>{a.courseName || '-'}</td><td>{a.students}</td><td>{a.completed}</td><td>{a.averagePercent === null ? '-' : `${a.averagePercent}%`}{a.withoutDuration ? ` (${a.withoutDuration} without a duration)` : ''}</td><td>{formatDuration(a.watchedSeconds)}</td></tr>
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
                    <td>{i.studentName}</td><td>{i.courseName || '-'}</td><td>{i.batchNames.length ? i.batchNames.join(', ') : '-'}</td><td>{i.lectureTitle}</td>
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
