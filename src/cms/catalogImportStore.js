import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../components/Login/firebase';
import { buildCatalogImport, DEMO_CATALOG_SOURCE } from './catalogImport';

// Signed admin session + existing Firestore rules; never uses a service account.
// Each transaction is create-only, deterministic, and safe to retry after interruption.
export async function publishDemoCatalog(user, onProgress = () => {}) {
  if (!db || !user) throw Object.assign(new Error('not-configured'), { code: 'not-configured' });
  const token = await user.getIdTokenResult();
  if (token.claims.admin !== true) throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
  const entries = buildCatalogImport();
  let created = 0, skipped = 0;
  for (let i = 0; i < entries.length; i += 45) {
    const chunk = entries.slice(i, i + 45).map(entry => ({ ...entry, ref: doc(db, entry.collection, entry.id) }));
    const result = await runTransaction(db, async tx => {
      const snapshots = await Promise.all(chunk.map(entry => tx.get(entry.ref)));
      let added = 0, existing = 0;
      snapshots.forEach((snap, index) => {
        const entry = chunk[index];
        if (snap.exists()) {
          if (snap.data().importSource !== DEMO_CATALOG_SOURCE) throw new Error('An existing document conflicts with the demo catalog. Nothing in this transaction was overwritten.');
          existing++;
          return;
        }
        tx.set(entry.ref, { ...entry.data, createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          ...(entry.collection === 'lectures' ? { publishedAt: serverTimestamp() } : {}) });
        added++;
      });
      return { added, existing };
    });
    created += result.added; skipped += result.existing;
    onProgress({ created, skipped, total: entries.length });
  }
  return { created, skipped, total: entries.length };
}
