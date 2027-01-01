import { publishDemoCatalog } from '../catalogImportStore';
import { DEMO_CATALOG_SOURCE } from '../catalogImport';
import { runTransaction } from 'firebase/firestore';

jest.mock('../../components/Login/firebase', () => ({ db: {} }));
jest.mock('firebase/firestore', () => ({ doc: (_db, collection, id) => `${collection}/${id}`, runTransaction: jest.fn(), serverTimestamp: () => 'SERVER_TIME' }));

const admin = { uid: 'admin-test', getIdTokenResult: async () => ({ claims: { admin: true } }) };
let records;
beforeEach(() => {
  records = new Map();
  runTransaction.mockReset();
  runTransaction.mockImplementation(async (_db, fn) => {
    const pending = new Map();
    const result = await fn({ get: async ref => ({ exists: () => records.has(ref), data: () => records.get(ref) }), set: (ref, data) => pending.set(ref, data), update: (ref, data) => pending.set(ref, { ...records.get(ref), ...data }) });
    pending.forEach((data, ref) => records.set(ref, data));
    return result;
  });
});

test('rejects a student before any database transaction', async () => {
  await expect(publishDemoCatalog({ uid: 'student', getIdTokenResult: async () => ({ claims: {} }) })).rejects.toMatchObject({ code: 'permission-denied' });
  expect(runTransaction).not.toHaveBeenCalled();
});

test('creates records once, preserves edits and uses server publication time', async () => {
  const first = await publishDemoCatalog(admin);
  expect(first.created).toBe(first.total);
  const lectureEntry = [...records.entries()].find(([ref]) => ref.startsWith('lectures/'));
  expect(lectureEntry[1]).toMatchObject({ publishedAt: 'SERVER_TIME', createdBy: 'admin-test', monitoring: 'off' });
  const batchEntry = [...records.entries()].find(([ref]) => ref.startsWith('batches/'));
  records.set(batchEntry[0], { ...batchEntry[1], name: 'Edited by admin', status: 'unpublished' });
  const second = await publishDemoCatalog(admin);
  expect(second).toMatchObject({ created: 0, skipped: first.total });
  expect(records.get(batchEntry[0])).toMatchObject({ name: 'Edited by admin', status: 'unpublished', importSource: DEMO_CATALOG_SOURCE });
});

test('fails safely on an unrelated record and never overwrites it', async () => {
  const firstRef = 'subjects/catalog-demo-v1-class-9-mathematics';
  records.set(firstRef, { name: 'Existing real content' });
  await expect(publishDemoCatalog(admin)).rejects.toThrow(/conflicts/);
  expect(records.get(firstRef)).toEqual({ name: 'Existing real content' });
  expect(records.size).toBe(1);
});


test('approved course publication preserves existing records and only edits the eight school covers', async () => {
  const { publishApprovedCourseUpdates } = require('../schoolImportStore');
  const { SCHOOL_SERIES, schoolBatchId, SCHOOL_SOURCE } = require('../schoolCurriculum');
  for (const series of SCHOOL_SERIES) records.set(`batches/${schoolBatchId(series)}`, { importSource: SCHOOL_SOURCE, name: `Existing ${series.name}`, status: 'published', subjectIds: ['original-subject'], createdBy: 'original-admin' });
  records.set('topics/old-neet', { title: 'Existing NEET material' });
  const first = await publishApprovedCourseUpdates(admin);
  expect(first).toMatchObject({ created: 2796, updated: 8, skipped: 0, total: 2804 });
  expect(records.get('topics/old-neet')).toEqual({ title: 'Existing NEET material' });
  for (const series of SCHOOL_SERIES) {
    const record = records.get(`batches/${schoolBatchId(series)}`);
    expect(record).toMatchObject({ name: `Existing ${series.name}`, status: 'published', subjectIds: ['original-subject'], createdBy: 'original-admin' });
    expect(record.coverUrl).toMatch(/^https:\/\/arya-pathshala-final\.vercel\.app\/assets\/Class_/);
  }
  const second = await publishApprovedCourseUpdates(admin);
  expect(second).toEqual({ created: 0, updated: 0, skipped: 2804, total: 2804 });
});

test('approved course updates cannot run with a student account', async () => {
  const { publishApprovedCourseUpdates } = require('../schoolImportStore');
  await expect(publishApprovedCourseUpdates({ uid: 'student', getIdTokenResult: async () => ({ claims: {} }) })).rejects.toMatchObject({ code: 'permission-denied' });
  expect(runTransaction).not.toHaveBeenCalled();
});
