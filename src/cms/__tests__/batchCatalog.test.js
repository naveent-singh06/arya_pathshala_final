import { batchCatalogType, matchesBatchCatalog } from '../batchCatalog';
const batch = { classId: 'neet', status: 'published' };
test('uses explicit free, paid, and both, or inherits the course', () => {
  expect(batchCatalogType(batch, [{ id: 'neet', free: false }])).toBe('paid');
  expect(batchCatalogType(batch)).toBe('free');
  expect(batchCatalogType({ ...batch, catalogType: 'both' })).toBe('both');
  expect(matchesBatchCatalog({ ...batch, catalogType: 'both' }, 'neet', 'free')).toBe(true);
  expect(matchesBatchCatalog({ ...batch, catalogType: 'both' }, 'neet', 'paid')).toBe(true);
  expect(matchesBatchCatalog({ ...batch, catalogType: 'paid' }, 'neet', 'free')).toBe(false);
  expect(matchesBatchCatalog({ ...batch, status: 'draft' }, 'neet', 'free')).toBe(false);
  expect(matchesBatchCatalog(batch, 'class-9', 'free')).toBe(false);
});
