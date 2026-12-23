import React, { useEffect, useState } from 'react';
import { createConsentClient } from './consentClient';

/**
 * Shown under a lecture ONLY when the server says this lecture is the one admin-designated Face Tracker demo.
 * It is a label and an explanation. It never asks for the camera, never records anything about the student and is
 * not attendance. Any failure (offline, not signed in, not the demo lecture) shows nothing at all.
 */
export default function DemoNotice({ lecture, getToken, client: injected }) {
  const [label, setLabel] = useState(null);
  const lectureId = lecture && lecture.id;
  useEffect(() => {
    let alive = true;
    setLabel(null);
    if (!lectureId) return undefined;
    const client = injected || createConsentClient({ getToken });
    client.demoStatus(lectureId).then((r) => {
      if (alive && r && r.ok && r.body && r.body.demo === true) setLabel(String(r.body.label || 'Demonstration only.'));
    }).catch(() => {});
    return () => { alive = false; };
  }, [lectureId, getToken, injected]);
  if (!label) return null;
  return (
    <div className="ap-card ap-panel" role="note" aria-label="Face Tracker demonstration">
      <strong>Face Tracker demo lecture</strong>
      <p className="ap-muted" style={{ margin: '6px 0 0' }}>{label} Camera features are part of paid batches only and need your separate consent.</p>
    </div>
  );
}
