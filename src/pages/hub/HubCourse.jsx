import React from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { CalendarDays, Clock } from 'lucide-react';
import { findCourse, byOrder, batchSubjects } from '../../cms/model';
import { batchesForTrack, trackFor, visibleNEETTracks, isVisibleNEETTrack } from '../../cms/catalogTracks';
import { PageHead, EmptyState } from '../../components/learn/shared';
import { useHub } from './HubContext';
import NotFound from '../NotFound';
import '../../styles/hub.css';

/** Step 2: the batches of one course (Class 9, Class 10, NEET, ...). */
export default function HubCourse() {
  const { classId } = useParams();
  const [query] = useSearchParams();
  const selected = classId === 'neet' && isVisibleNEETTrack(query.get('track')) ? trackFor(query.get('track')) : null;
  const { data, enrolled, enroll, user, isAdmin, localPreview } = useHub();
  const course = findCourse(data, classId);
  if (!course) return <NotFound what="course" />;
  const batches = batchesForTrack(data.batches, classId, selected && selected.value).filter(b => isVisibleNEETTrack(b.catalogKey)).sort(byOrder);
  if (selected && batches.length === 1) return <Navigate replace to={`/hub/${classId}/${batches[0].id}`} />;
  return (
    <div className="ap-stack" style={{ gap: 16 }}>
      <nav className="ap-crumbs" aria-label="Breadcrumb"><Link to="/hub">All courses</Link> / <span aria-current="page">{course.title}</span></nav>
      <PageHead title={selected ? selected.label : course.title} description={selected ? 'Choose a published batch for this learning track.' : course.description || 'Choose a batch to start learning.'} />
      {classId === 'neet' && (
        <nav className="ap-row ap-row--wrap" aria-label="NEET learning tracks">
          <Link className="ap-btn ap-btn--ghost ap-btn--sm" to="/hub/neet">All NEET batches</Link>
          {visibleNEETTracks.map((track) => <Link key={track.value} className={`ap-btn ap-btn--sm ${selected && selected.value === track.value ? 'ap-btn--primary' : 'ap-btn--ghost'}`} to={`/hub/neet?track=${track.value}`}>{track.label}</Link>)}
        </nav>
      )}
      {!batches.length ? (
        <EmptyState title={`${course.title} content is coming soon`} action={isAdmin ? <Link className="ap-btn ap-btn--primary" to="/admin/content/batches">Create a batch</Link> : null}>
          Nothing has been published for {selected ? selected.label : course.title} yet. Batches, subjects, lectures, notes and practice will appear here after your teacher publishes them.
          {isAdmin && ' You are an admin: add a batch, subjects, chapters and topics in the content portal, then press Publish.'}
        </EmptyState>
      ) : (
        <div className="ap-grid-3">
          {batches.map((b) => {
            const joined = enrolled.includes(b.id);
            const count = batchSubjects(data, b).length;
            return (
              <article key={b.id} className="ap-card hub-batch">
                {b.coverUrl ? <img className="hub-batch__cover" src={b.coverUrl} alt="" loading="lazy" /> : <div className="hub-batch__cover hub-batch__cover--blank" aria-hidden="true" />}
                <div className="hub-batch__body">
                  <h2>{b.name}</h2>
                  {b.description && <p className="ap-muted">{b.description}</p>}
                  <p className="ap-muted hub-batch__meta">
                    {b.session && <span><CalendarDays size={14} aria-hidden="true" /> {b.session}</span>}
                    {b.duration && <span><Clock size={14} aria-hidden="true" /> {b.duration}</span>}
                    <span>{count} {count === 1 ? 'subject' : 'subjects'}</span>
                  </p>
                  <div className="ap-row ap-row--wrap">
                    <Link className="ap-btn ap-btn--primary ap-btn--sm" to={`/hub/${classId}/${b.id}`}>{joined ? 'Open batch' : 'View batch'}</Link>
                    {joined ? <span className="ap-badge ap-badge--ok">Enrolled</span> : (user || localPreview) && enroll ? (
                      <button type="button" className="ap-btn ap-btn--accent ap-btn--sm" onClick={() => enroll(b.id, classId).catch(() => {})}>Enroll</button>
                    ) : <Link className="ap-btn ap-btn--ghost ap-btn--sm" to="/login">Log in to enroll</Link>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
