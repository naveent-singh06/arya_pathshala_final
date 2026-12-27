import React, { useState } from 'react';
import { classifySample } from './attention';
import { createAggregator } from './aggregator';
import ReportView from './ReportView';


// Synthetic fixtures only. No media devices, user identity, network, or persistence.
export function simulateTrackerReport() {
  const agg = createAggregator({ startMs: 0 });
  const facing = { faceCount: 1, yaw: 0, pitch: 0, faceSize: 0.4, brightness: 120, inFrame: true };
  const segments = [[facing, 8], [{ ...facing, yaw: 60 }, 4], [{ faceCount: 0, brightness: 120 }, 3], [{ ...facing, brightness: 10 }, 5]];
  let t = 0;
  agg.setPlaying(true, t);
  segments.forEach(([sample, seconds]) => {
    for (let i = 0; i < seconds; i += 1) {
      agg.sample(classifySample(sample), t);
      t += 1000;
    }
  });
  agg.setPlaying(false, t);
  const { counters: c } = agg.snapshot(t);
  const total = t / 1000;
  const bucket = (ms) => ({ seconds: ms / 1000, percent: Math.round(ms / t * 100) });
  return {
    disclaimer: 'SIMULATED DATA ONLY: this is an example report, not a student measurement.',
    percentBasis: 'synthetic lecture time',
    trackedSeconds: total, lectureDurationSec: 40, trackingUptimePercent: 100, estimableSharePercent: 60,
    pausedSeconds: 0, interruptions: 0,
    facePresent: bucket(c.facingMs + c.awayMs),
    faceAbsent: bucket(c.noFaceMs), screenFacing: bucket(c.facingMs),
    lookingAway: bucket(c.awayMs), unknown: bucket(c.lowConfidenceMs)
  };
}

export default function LocalTrackerDemo({ presentation = false }) {
  const [report, setReport] = useState(() => presentation ? simulateTrackerReport() : null);
  const [example, setExample] = useState(null);
  return (
    <section className="ap-card ap-panel" aria-label={presentation ? "Presentation Face Tracker simulation" : "Local Face Tracker simulation"}>
      <h2>Phase 3D Face Tracker <span className="ap-badge">Demo only</span></h2>
      <p><strong>AI tracker OFF.</strong> Simulated data only. {presentation && "The example is not connected to the presenter camera or any student."}</p>
      <details><summary>About the demo</summary><p>The report simulation uses no camera or microphone. Real tracking needs an approved model and consent.</p></details>
      <div className="ap-row ap-row--wrap" aria-label="Simulated signals">
        <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => setExample('facing')}>Demo: screen-facing</button>
        <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => setExample('away')}>Demo: turned away</button>
        <button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" onClick={() => setExample('unknown')}>Demo: unclear</button>
      </div>
      {example && <p className={'hub-camera-signal hub-camera-signal--' + example} role="status"><span aria-hidden="true" />{example === 'facing' ? 'Demo only: facing the screen' : example === 'away' ? 'Demo only: face turned away · return to your lecture when ready' : 'Demo only: reading uncertain'}</p>}
      <button type="button" className="ap-btn ap-btn--accent" onClick={() => setReport(simulateTrackerReport())}>Run simulated session</button>
      {report && <><ReportView report={report} heading="Simulated lecture report" watchProgress={{ percent: 75, watchedSeconds: 30 }} /><button type="button" className="ap-btn ap-btn--ghost" onClick={() => setReport(null)}>Reset simulation</button></>}
    </section>
  );
}