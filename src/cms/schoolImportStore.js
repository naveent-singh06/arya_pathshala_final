import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../components/Login/firebase';
import { schoolImportGroups, SCHOOL_SOURCE } from './schoolCurriculum';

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
        tx.set(refs[index], { ...entries[index].data, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        added++;
      });
      return { added, existing };
    });
    created += result.added; skipped += result.existing;
    onProgress({ created, skipped, total });
  }
  return { created, skipped, total };
}
