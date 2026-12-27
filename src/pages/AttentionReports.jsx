import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../components/Login/firebase';
import { createEngagementClient } from '../engagement/faceTracker/engagementClient';
import ReportView from '../engagement/faceTracker/ReportView';
import { createProgressClient } from '../engagement/progressClient';

// The student's own post-lecture presence/attention estimates. Only their own sessions are ever returned by the server.
const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));

export default function AttentionReports({ makeClient = createEngagementClient, makeProgressClient = createProgressClient }) {
  const [state, setState] = useState({ loading: true });
  const [watchItems, setWatchItems] = useState([]);
  const [erase, setErase] = useState({ confirming: false, busy: false, result: null });

  async function deleteData() {
    setErase({ confirming: false, busy: true, result: null });
    const r = await makeClient({ getToken }).deleteMyReports();
    if (r.ok && r.body.engagementData === 'deleted') {
      setState({ loading: false, reports: [] });
      setErase({ confirming: false, busy: false, result: 'deleted' });
    } else if (r.ok && r.body.engagementData === 'pending') setErase({ confirming: false, busy: false, result: 'pending' });
    else setErase({ confirming: false, busy: false, result: 'failed' });
  }
  useEffect(() => {
    let alive = true;
    makeClient({ getToken }).myReports().then((r) => {
      if (!alive) return;
      if (r.ok && Array.isArray(r.body.reports)) setState({ loading: false, reports: r.body.reports });
      else setState({ loading: false, reports: [], unavailable: true });
    });
    return () => { alive = false; };
  }, [makeClient]);

  useEffect(() => {
    let alive = true;
    makeProgressClient({ getToken }).myProgress().then((r) => {
      if (alive && r.ok && Array.isArray(r.body.items)) setWatchItems(r.body.items);
    }).catch(() => {});
    return () => { alive = false; };
  }, [makeProgressClient]);

  return (
    <main className="ap-stack" style={{ gap: 16, padding: 16 }}>
      <h1>My lecture attention estimates</h1>
      <p className="ap-muted"><strong>Approximate attention estimates</strong> from camera readings processed on your own device. Looking at the screen does not prove that you are paying attention or learning. These numbers are not a grade, a ranking, a disciplinary decision or verified attendance, and they are not used for marks, attendance, ranking or discipline. <Link to="/dashboard">Back to dashboard</Link></p>
      {state.loading && <p>Loading…</p>}
      {!state.loading && state.unavailable && <p role="status">Reports are not available right now.</p>}
      {!state.loading && !state.unavailable && state.reports.length === 0 && <p role="status">No reports yet. A report appears here after a lecture you chose to track with the camera.</p>}
      <section aria-label="Delete camera-tracking data">
        <h2>Delete camera-tracking data</h2>
        <p className="ap-muted">This deletes your camera-tracking data only: the attention estimates and tracking sessions shown on this page. It does <strong>not</strong> delete your consent records, any parent or guardian evidence, your lecture watch time, your account, or any other data in the app. Deleting it does not withdraw your consent: to stop camera tracking for a course, withdraw your consent in the lecture panel.</p>
        {!erase.confirming && <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" disabled={erase.busy} onClick={() => setErase({ ...erase, confirming: true })}>Delete camera-tracking data</button>}
        {erase.confirming && (
          <p role="alertdialog" aria-label="Confirm deleting camera-tracking data">
            Delete all your camera-tracking data? This cannot be undone. Consent records, guardian evidence, lecture watch time and your account are kept.{' '}
            <button type="button" className="ap-btn ap-btn--sm ap-btn--primary" onClick={deleteData}>Yes, delete camera-tracking data</button>{' '}
            <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => setErase({ ...erase, confirming: false })}>Cancel</button>
          </p>
        )}
        {erase.result === 'deleted' && <p role="status">Your camera-tracking data was deleted. Consent records, guardian evidence, lecture watch time and your account are not part of this and were not deleted.</p>}
        {erase.result === 'pending' && <p role="status">Deleting your camera-tracking data has started but is not finished yet. Nothing is shown to anyone in the meantime, and it will be retried.</p>}
        {erase.result === 'failed' && <p role="alert">Could not delete right now. Nothing has been reported as deleted. Please try again.</p>}
      </section>
      {(state.reports || []).map((r) => <ReportView key={r.id} report={r} heading={r.lectureTitle || 'Lecture'} showLimitations={false} watchProgress={watchItems.find((item) => item.lectureId === r.lectureId)} />)}
    </main>
  );
}
