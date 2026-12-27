import React, { useMemo, useState } from 'react';
import { useAdmin } from './AdminContext';
import { Notice } from './ui';
import { buildCatalogImport } from '../cms/catalogImport';
import { publishDemoCatalog } from '../cms/catalogImportStore';
import { describeError } from '../cms/store';

export default function CatalogImport() {
  const { user, content } = useAdmin();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const counts = useMemo(() => buildCatalogImport().reduce((acc, entry) => ({ ...acc, [entry.collection]: (acc[entry.collection] || 0) + 1 }), {}), []);
  async function publish() {
    if (busy || !confirmed || content.status !== 'ready') return;
    setBusy(true); setError(''); setComplete(false); setProgress(null);
    try { setProgress(await publishDemoCatalog(user, setProgress)); setComplete(true); setConfirmed(false); content.reload(); }
    catch (e) { setError(e.code ? describeError(e) : 'Import stopped. Existing records are preserved; retry to continue.'); }
    finally { setBusy(false); }
  }
  return <section className="ap-card ap-panel ap-stack">
    <h2>Publish reviewed demo curriculum</h2>
    <p>Copy the localhost curriculum outline into Manage Content: {counts.batches} demo batches, {counts.chapters} chapters, {counts.topics} topics, {counts.lectures} supplied lecture and {counts.questions} sample questions and {counts.resources || 0} sample PDFs. NEET Biology includes Classes 11 and 12. All records remain editable.</p>
    <p className="ap-muted">No existing record is overwritten. Demo items are free catalog entries, not paid entitlements. Original sample notes and questions are labelled as demo; teacher resources can be added separately. Camera monitoring remains off.</p>
    <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} /> Publish these clearly labelled demo records to the live Study Hub.</label>
    <div><button className="ap-btn ap-btn--primary" type="button" onClick={publish} disabled={!confirmed || busy || content.status !== 'ready'}>{busy ? 'Publishing…' : 'Publish demo curriculum'}</button></div>
    {progress && <Notice kind="info">{progress.created + progress.skipped} / {progress.total} checked. {progress.created} created, {progress.skipped} already imported.</Notice>}
    {complete && <Notice kind="ok">Demo curriculum published. Open the student Study Hub to verify the batches.</Notice>}
    {error && <Notice kind="error">{error}</Notice>}
  </section>;
}
