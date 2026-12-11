// Publication times of a lecture, as written from the Admin screen. Kept in its own small module so the content store stays unchanged.
import { deleteField, serverTimestamp } from 'firebase/firestore';

/**
 * The publication times a lecture carries (server clock only; firestore.rules enforces exactly this, so a stale screen can be refused but
 * can never write a wrong time). Only lectures have them. `previous` is the lecture as loaded (null for a new one), `nextStatus` the status
 * being saved. Returns the extra fields to merge into the write; an ordinary edit, a reorder or a republish of a stamped lecture adds nothing
 * for publishedAt, because the first publication time is kept for good.
 *   becomes published, never stamped  -> publishedAt = server time
 *   becomes published, was withdrawn  -> unpublishedAt removed
 *   leaves published (draft or unpublished) -> unpublishedAt = server time
 */
export function lecturePublicationFields({ name, previous, nextStatus }) {
  if (name !== 'lectures') return {};
  const was = previous ? previous.status : undefined;
  const out = {};
  if (nextStatus === 'published' && was !== 'published') {
    if (!previous || previous.publishedAt == null) out.publishedAt = serverTimestamp();
    if (previous && previous.unpublishedAt != null) out.unpublishedAt = deleteField();
  } else if (was === 'published' && nextStatus !== undefined && nextStatus !== 'published') {
    out.unpublishedAt = serverTimestamp();
  }
  return out;
}
