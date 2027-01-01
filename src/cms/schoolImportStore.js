import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../components/Login/firebase';
import { schoolImportGroups, SCHOOL_SOURCE, SCHOOL_SERIES, schoolBatch, neetChapterImportGroups, neetPracticeImportGroups } from './schoolCurriculum';
import { NEET_CHAPTER_SOURCE } from './catalogTracks';

// One atomic create-only transaction per subject. Existing content is never overwritten.
export async function publishSchoolOneShots(user, onProgress = () => {}) {
  if (!db || !user) throw Object.assign(new Error('not-configured'), { code: 'not-configured' });
  const token = await user.getIdTokenResult();
  if (token.claims.admin !== true) throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
  const groups = schoolImportGroups();
  let created = 0, skipped = 0;
  const total = groups.flat().length;
  for (const entries of groups) {
    const result = await runTransaction(db, async tx => {
      const refs = entries.map(entry => doc(db, entry.collection, entry.id));
      const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
      let added = 0, existing = 0;
      snaps.forEach((snap, index) => {
        if (snap.exists()) {
          if (snap.data().importSource !== SCHOOL_SOURCE) throw new Error('A conflicting record exists. No records in this group were changed.');
          existing++; return;
        }
        tx.set(refs[index], { ...entries[index].data, ...approvedCover(entries[index].data), createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        added++;
      });
      return { added, existing };
    });
    created += result.added; skipped += result.existing;
    onProgress({ created, skipped, total });
  }
  return { created, skipped, total };
}


// The deployed art assets are HTTPS URLs in Firestore. Local previews retain relative asset paths.
function approvedCover(data) {
  return data.coverUrl?.startsWith('/assets/') ? { coverUrl: `https://arya-pathshala-final.vercel.app${data.coverUrl}` } : {};
}
export async function publishApprovedCourseUpdates(user, onProgress = () => {}) {
  if (!db || !user) throw Object.assign(new Error('not-configured'), { code: 'not-configured' });
  const token = await user.getIdTokenResult();
  if (token.claims.admin !== true) throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
  const groups = [...neetChapterImportGroups(), ...neetPracticeImportGroups()];
  const school = SCHOOL_SERIES.map((series, order) => schoolBatch(series, order));
  const total = groups.flat().length + school.length;
  let created = 0, skipped = 0, updated = 0;
  for (const entries of groups) {
    const result = await runTransaction(db, async tx => {
      const refs = entries.map(entry => doc(db, entry.collection, entry.id));
      const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
      let added = 0, existing = 0;
      snaps.forEach((snap, index) => {
        if (snap.exists()) {
          if (snap.data().importSource !== NEET_CHAPTER_SOURCE) throw new Error('Existing NEET record conflict. Nothing overwritten.');
          existing++; return;
        }
        tx.set(refs[index], { ...entries[index].data, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        added++;
      });
      return { added, existing };
    });
    created += result.added; skipped += result.existing;
    onProgress({ created, skipped, updated, total });
  }
  const result = await runTransaction(db, async tx => {
    const refs = school.map(batch => doc(db, 'batches', batch.id));
    const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
    let changed = 0, existing = 0;
    snaps.forEach((snap, i) => {
      if (!snap.exists() || snap.data().importSource !== SCHOOL_SOURCE) throw new Error('School batch missing or conflicting; no covers changed.');
      const cover = approvedCover(school[i]);
      if (!cover.coverUrl || snap.data().coverUrl === cover.coverUrl) { existing++; return; }
      tx.update(refs[i], { ...cover, updatedAt: serverTimestamp() });
      changed++;
    });
    return { changed, existing };
  });
  updated += result.changed; skipped += result.existing;
  const report = { created, skipped, updated, total };
  onProgress(report); return report;
}
