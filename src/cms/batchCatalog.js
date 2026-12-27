export const BATCH_CATALOG_TYPES = ['inherit', 'free', 'paid', 'both'];
export function batchCatalogType(batch, courses = []) {
  if (['free', 'paid', 'both'].includes(batch.catalogType)) return batch.catalogType;
  return courses.find((course) => course.id === batch.classId)?.free === false ? 'paid' : 'free';
}
export function matchesBatchCatalog(batch, classId, filter, courses = []) {
  if (batch.classId !== classId || batch.status !== 'published') return false;
  const type = batchCatalogType(batch, courses);
  return type === 'both' || type === filter;
}
