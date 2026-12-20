import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../../components/Login/firebase';
import { createProgressClient, formatDuration } from '../../engagement/progressClient';
import { ProgressBar } from '../../components/learn/shared';

// The student's own lecture watch progress, based on playback the browser reports and the server checks for plausibility (not on a button).
// It is about VIDEO watched only: no camera data is used or shown here.
const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));

const ATTENDANCE_REASONS = {
  not_enrolled: 'you were not enrolled in a batch for this course',
  batch_changed: 'your batch changed while you were watching',
  course_not_paid: 'this course is not a paid course',
  lecture_unavailable: 'the lecture was not available',
};

/** What the SERVER says about attendance for one lecture. The page never decides "marked" itself; no state, no line. */
export function attendanceLine(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.state === 'marked') return 'Attendance: marked';
  if (a.state === 'pending') return 'Attendance: counts while this tab is in front of you';
  if (a.state === 'eligible') return a.reason ? `Attendance: not marked (${ATTENDANCE_REASONS[a.reason] || 'it could not be counted'})` : 'Attendance: being recorded';
  return null; // unavailable: nothing to say
}

export default function LectureWatchProgress({ makeClient = createProgressClient }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let alive = true;
    makeClient({ getToken }).myProgress().then((r) => {
      if (!alive) return;
      setState(r.ok && Array.isArray(r.body.items) ? { loading: false, items: r.body.items } : { loading: false, items: [], unavailable: true });
    });
    return () => { alive = false; };
  }, [makeClient]);

  if (state.loading) return <section className="ap-card" aria-label="Lecture watch progress"><p className="ap-muted">Loading your lecture progress…</p></section>;
  if (state.unavailable) return null; // signed out, offline or the server is not set up: the rest of the dashboard still works
  const items = state.items;
  const done = items.filter((i) => i.completed).length;
  return (
    <section className="ap-card ap-stack" aria-label="Lecture watch progress" style={{ gap: 10 }}>
      <h2>My lecture watch progress</h2>
      {items.length === 0 ? (
        <p className="ap-muted">No tracked lectures yet. Progress appears here after you watch a lecture of a paid course in Arya Pathshala.</p>
      ) : (
        <>
          <p className="ap-muted">{done} of {items.length} lectures completed. A lecture counts as completed when your reported playback covers at least 90% of its length; skipping ahead does not count. This is a progress indicator, not proof of learning.</p>
          <ul className="ap-stack" style={{ gap: 10, listStyle: 'none', padding: 0, margin: 0 }}>
            {items.map((i) => (
              <li key={i.lectureId}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong>{i.lectureTitle}</strong>
                  <span>{i.completed ? 'Completed' : typeof i.percent === 'number' ? `${i.percent}% watched` : 'Progress saved'}</span>
                </div>
                {(i.completed || typeof i.percent === 'number') && <ProgressBar percent={i.completed ? 100 : i.percent} label={`${i.lectureTitle} watched`} />}
                {!i.completed && typeof i.percent !== 'number' && <span className="ap-muted">Your watching is saved, but this lecture cannot be marked completed yet because its length has not been set by your teacher. </span>}
                {attendanceLine(i.attendance) && <span className="ap-muted" data-testid="attendance-line">{attendanceLine(i.attendance)}. </span>}
                <span className="ap-muted">{i.courseName ? `${i.courseName} · ` : ''}Watched {formatDuration(i.watchedSeconds)}{i.lastWatchedAtMs ? ` · last on ${new Date(i.lastWatchedAtMs).toLocaleDateString()}` : ''}</span>
              </li>
            ))}
          </ul>
          <p className="ap-muted"><Link to="/hub">Open the Study Hub</Link> to continue where you left off.</p>
        </>
      )}
    </section>
  );
}
