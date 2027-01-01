import React, { useState } from 'react';
import { useAdmin } from './AdminContext';
import { Notice } from './ui';
import { SCHOOL_SERIES } from '../cms/schoolCurriculum';
import { publishSchoolOneShots, publishApprovedCourseUpdates } from '../cms/schoolImportStore';
import { describeError } from '../cms/store';
export default function SchoolImport() {
  const { user, content } = useAdmin();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [updatesConfirmed, setUpdatesConfirmed] = useState(false);
  const [updatesDone, setUpdatesDone] = useState(false);
  const count = SCHOOL_SERIES.reduce((n, s) => n + s.chapters.length, 0);
  async function publish() {
    if (!confirmed || busy || content.status !== 'ready') return;
    setBusy(true); setError(''); setDone(false);
    try { setProgress(await publishSchoolOneShots(user, setProgress)); setDone(true); setConfirmed(false); content.reload(); }
    catch (e) { setError(e.code ? describeError(e) : 'Import stopped. Existing records are preserved; retry to continue.'); }
    finally { setBusy(false); }
  }
  async function publishUpdates() {
    if (!updatesConfirmed || busy || content.status !== 'ready') return;
    setBusy(true); setError(''); setDone(false); setUpdatesDone(false); setProgress(null);
    try { setProgress(await publishApprovedCourseUpdates(user, setProgress)); setUpdatesDone(true); setUpdatesConfirmed(false); content.reload(); }
    catch (e) { setError(e.code ? describeError(e) : 'Update stopped. Records already published remain intact; retry safely.'); }
    finally { setBusy(false); }
  }
  return <section className="ap-card ap-panel ap-stack">
    <h2>Publish NCERT Class 9 &amp; 10 One Shot courses</h2>
    <p>2026–27: {SCHOOL_SERIES.length} batches, {count} chapter outlines, one editable One Shot slot per chapter. No teacher videos, notes or quiz answers are fabricated. Existing batches and NEET content are preserved.</p>
    <ul>{SCHOOL_SERIES.map(s => <li key={s.id}>Class {s.grade} · One Shot {s.name}: {s.chapters.length} chapters / prescribed sections ({s.book})</li>)}</ul>
    <p><a href="https://cbseacademic.nic.in/curriculum_2027.html" target="_blank" rel="noreferrer">Official CBSE 2026–27 curriculum</a></p>
    <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} /> Publish these eight NCERT One Shot batch outlines.</label>
    <div><button className="ap-btn ap-btn--primary" type="button" disabled={!confirmed || busy || content.status !== 'ready'} onClick={publish}>{busy ? 'Publishing school courses…' : 'Publish NCERT One Shot courses'}</button></div>
    <h3>Publish reviewed NEET chapter series and school covers</h3>
    <p>Creates the five NEET chapter series including Most Expected parts and both test-series outlines. Adds original NCERT-aligned practice questions (not verified PYQs), and checks the eight school covers. Teacher test papers and PDFs are not fabricated. No existing chapters, videos, quizzes or student records are overwritten.</p>
    <label><input type="checkbox" checked={updatesConfirmed} disabled={busy} onChange={e => setUpdatesConfirmed(e.target.checked)} /> Apply the approved course update.</label>
    <div><button className="ap-btn ap-btn--primary" type="button" disabled={!updatesConfirmed || busy || content.status !== 'ready'} onClick={publishUpdates}>Publish approved course updates</button></div>
    {updatesDone && <Notice kind="ok">Approved course updates published successfully.</Notice>}
    {progress && <Notice kind="info">{progress.created + progress.skipped + (progress.updated || 0)} / {progress.total} checked. {progress.created} created; {progress.skipped} already present; {progress.updated || 0} covers updated.</Notice>}
    {done && <Notice kind="ok">NCERT One Shot courses published successfully.</Notice>}
    {error && <Notice kind="error">{error}</Notice>}
  </section>;
}
