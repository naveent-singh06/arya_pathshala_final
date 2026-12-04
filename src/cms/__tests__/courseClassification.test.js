const mockSetDoc = jest.fn(() => Promise.resolve());
const mockUpdateDoc = jest.fn(() => Promise.resolve());
let mockExists = false;

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), getDocs: jest.fn(), addDoc: jest.fn(), deleteDoc: jest.fn(), query: jest.fn(), where: jest.fn(), writeBatch: jest.fn(),
  serverTimestamp: () => 'TS',
  doc: (db, col, id) => ({ col, id }),
  getDoc: () => Promise.resolve({ exists: () => mockExists }),
  setDoc: (...a) => mockSetDoc(...a),
  updateDoc: (...a) => mockUpdateDoc(...a),
}));
jest.mock('../../components/Login/firebase', () => ({ db: {} }));

const { saveCourseClassification } = require('../store');
const user = { uid: 'admin1' };

beforeEach(() => {
  mockSetDoc.mockClear();
  mockUpdateDoc.mockClear();
  mockExists = false;
});

test('a built-in course with no document gets one, using the course id as the document id', async () => {
  await saveCourseClassification({ id: 'class-10', title: 'Class 10', order: 0 }, { free: false, monitoring: 'off' }, user);
  const [ref, doc] = mockSetDoc.mock.calls[0];
  expect(ref).toEqual({ col: 'courses', id: 'class-10' });
  expect(doc).toMatchObject({ title: 'Class 10', status: 'published', free: false, monitoring: 'off', createdBy: 'admin1' });
  expect(mockUpdateDoc).not.toHaveBeenCalled();
});

test('an existing document only has its classification fields updated', async () => {
  mockExists = true;
  await saveCourseClassification({ id: 'x', title: 'Keep my title' }, { free: false, monitoring: 'on' }, user);
  expect(mockUpdateDoc.mock.calls[0][1]).toEqual({ free: false, monitoring: 'on', updatedAt: 'TS' });
  expect(mockSetDoc).not.toHaveBeenCalled();
});

test('monitoring is never stored as on for a free course', async () => {
  await saveCourseClassification({ id: 'class-9', title: 'Class 9' }, { free: true, monitoring: 'on' }, user);
  expect(mockSetDoc.mock.calls[0][1]).toMatchObject({ free: true, monitoring: 'off' });
});

test('free must be an explicit true or false', async () => {
  for (const free of [undefined, null, 'paid', 0, 'false']) {
    await expect(saveCourseClassification({ id: 'c', title: 'C' }, { free, monitoring: 'on' }, user)).rejects.toThrow();
  }
  expect(mockSetDoc).not.toHaveBeenCalled();
  expect(mockUpdateDoc).not.toHaveBeenCalled();
});
