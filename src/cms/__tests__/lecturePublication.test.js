jest.mock('firebase/firestore', () => ({
  serverTimestamp: () => ({ __sentinel: 'serverTimestamp' }),
  deleteField: () => ({ __sentinel: 'deleteField' }),
}));
const { lecturePublicationFields: f } = require('../publication');

const TS = { __sentinel: 'serverTimestamp' };
const DEL = { __sentinel: 'deleteField' };
const stamped = { status: 'published', publishedAt: { seconds: 1 } };

describe('lecturePublicationFields (server clock only)', () => {
  test('only lectures carry publication times', () => {
    expect(f({ name: 'courses', previous: null, nextStatus: 'published' })).toEqual({});
    expect(f({ name: 'topics', previous: { status: 'draft' }, nextStatus: 'published' })).toEqual({});
  });
  test('a new published lecture gets publishedAt = server time', () => {
    expect(f({ name: 'lectures', previous: null, nextStatus: 'published' })).toEqual({ publishedAt: TS });
  });
  test('a new draft lecture gets nothing', () => {
    expect(f({ name: 'lectures', previous: null, nextStatus: 'draft' })).toEqual({});
  });
  test('draft -> published stamps publishedAt once', () => {
    expect(f({ name: 'lectures', previous: { status: 'draft' }, nextStatus: 'published' })).toEqual({ publishedAt: TS });
  });
  test('an ordinary edit of a published lecture adds nothing', () => {
    expect(f({ name: 'lectures', previous: stamped, nextStatus: 'published' })).toEqual({});
  });
  test('published -> draft or unpublished sets unpublishedAt', () => {
    expect(f({ name: 'lectures', previous: stamped, nextStatus: 'draft' })).toEqual({ unpublishedAt: TS });
    expect(f({ name: 'lectures', previous: stamped, nextStatus: 'unpublished' })).toEqual({ unpublishedAt: TS });
  });
  test('republish keeps the first publishedAt and clears unpublishedAt', () => {
    const prev = { status: 'unpublished', publishedAt: { seconds: 1 }, unpublishedAt: { seconds: 2 } };
    expect(f({ name: 'lectures', previous: prev, nextStatus: 'published' })).toEqual({ unpublishedAt: DEL });
  });
  test('republish of a legacy lecture that was never stamped gets publishedAt', () => {
    expect(f({ name: 'lectures', previous: { status: 'unpublished' }, nextStatus: 'published' })).toEqual({ publishedAt: TS });
  });
  test('draft -> draft adds nothing', () => {
    expect(f({ name: 'lectures', previous: { status: 'draft' }, nextStatus: 'draft' })).toEqual({});
  });
});
