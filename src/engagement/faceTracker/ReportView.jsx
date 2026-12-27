import React from 'react';

// One lecture's presence/attention report. Used by the student's reports page, the Study Hub (after Stop) and the admin page.
// Everything shown here was calculated on the server from time counters. It is always labelled as an approximate estimate, and never as a grade, ranking, discipline indicator or verified attendance.

const fmt = (sec) => {
  if (!Number.isFinite(sec)) return '-';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m} min ${s} s` : `${s} s`;
};
const pct = (b) => (b && b.percent !== null && b.percent !== undefined ? `${b.percent}%` : '-');
const line = (label, b) => (
  <tr key={label}>
    <th scope="row">{label}</th>
    <td>{fmt(b && b.seconds)}</td>
    <td>{pct(b)}</td>
  </tr>
);
const END_TEXT = {
  stale: 'This session ended automatically because the page stopped reporting.',
  superseded: 'This session ended because tracking was started again for the same lecture.',
  window_closed: 'This session ended because the tracking period for the lecture closed.',
};
const when = (ms) => (ms ? new Date(ms).toLocaleString() : '-');

export default function ReportView({ report, heading, showLimitations = true, watchProgress }) {
  if (!report) return null;
  return (
    <article className="ft-report" aria-label={heading || 'Approximate attention estimate report'}>
      {heading && <h3>{heading}</h3>}
      <details className="ft-estimate" data-testid="ft-approximate"><summary><strong>Approximate attention estimate.</strong> About these estimates</summary><p>Looking at the screen does not prove learning or attention. These numbers are not a grade, a ranking, a discipline mark or verified attendance, and must not be used as one.</p><p>Orientation is not verified eye contact or distraction. Unknown readings stay separate.</p>{report.disclaimer && !report.disclaimer.startsWith("SIMULATED DATA ONLY") && <p>{report.disclaimer}</p>}</details>
      {report.disclaimer?.startsWith("SIMULATED DATA ONLY") && <p className="ap-muted"><strong>SIMULATED DATA ONLY</strong></p>}
      {END_TEXT[report.endReason] && <p className="ap-muted" data-testid="ft-end-reason">{END_TEXT[report.endReason]}</p>}
      <div className="ap-row ap-row--wrap" aria-label="Lecture playback and camera coverage">{watchProgress && <span className="ap-badge"><strong>{Number.isFinite(watchProgress.percent) ? watchProgress.percent + "% watched" : "Watch percentage unavailable"}</strong> · {fmt(watchProgress.watchedSeconds)}</span>}{Number.isFinite(report.estimableSharePercent) && <span className="ap-badge"><strong>{report.estimableSharePercent}%</strong> estimable coverage</span>}</div>
      <dl className="ft-status">
        {report.startedAtMs ? <div className="ft-row"><dt>Started</dt><dd>{when(report.startedAtMs)}</dd></div> : null}
        {report.lectureDurationSec !== undefined && <div className="ft-row"><dt>Lecture length</dt><dd>{fmt(report.lectureDurationSec)}</dd></div>}
        <div className="ft-row"><dt>Time tracked while the video played</dt><dd>{fmt(report.trackedSeconds)}</dd></div>
        <div className="ft-row"><dt>Tracking uptime</dt><dd>{report.trackingUptimePercent === null || report.trackingUptimePercent === undefined ? '-' : `${report.trackingUptimePercent}%`}</dd></div>
        <div className="ft-row"><dt>Camera interruptions</dt><dd>{report.interruptions}{report.interruptedSeconds ? ` (${fmt(report.interruptedSeconds)} lost)` : ''}</dd></div>
        <div className="ft-row"><dt>Tracking paused</dt><dd>{fmt(report.pausedSeconds)}</dd></div>
      </dl>
      <table className="ft-table">
        <caption>Approximate estimate, as a share of tracked time ({report.percentBasis})</caption>
        <thead><tr><th scope="col">Estimate</th><th scope="col">Time</th><th scope="col">Share</th></tr></thead>
        <tbody>
          {line('A face was in view', report.facePresent)}
          {line('No face detected', report.faceAbsent)}
          {line('Face towards the screen (estimate)', report.screenFacing)}
          {line('Face turned away (estimate)', report.lookingAway)}
          {line('Not enough confidence to tell', report.unknown)}
          {report.multipleFaces && report.multipleFaces.seconds > 0 && line('  of which: more than one face in view', report.multipleFaces)}
        </tbody>
      </table>
      {showLimitations && Array.isArray(report.limitations) && (
        <details>
          <summary>How reliable is this?</summary>
          <ul>{report.limitations.map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      )}
    </article>
  );
}
