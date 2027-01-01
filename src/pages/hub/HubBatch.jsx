import React, { useMemo } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { BookOpen, Clock, Users } from 'lucide-react';
import { findCourse, buildTree, batchSubjects, batchTeachers, subjectProgress, batchProgress } from '../../cms/model';
import { PageHead, ProgressBar, EmptyState } from '../../components/learn/shared';
import { useHub } from './HubContext';
import NotFound from '../NotFound';
import { SCHOOL_SOURCE } from '../../cms/schoolCurriculum';
import { batchTrackKey, PYQ_EXAM_SESSIONS } from '../../cms/catalogTracks';
import ChapterTests from './ChapterTests';
import {useFocusedExam, QuitTestDialog} from './FocusedExamExit';
import '../../styles/hub.css';

/** Step 3: the batch dashboard. */
export default function HubBatch() {
  const { classId, batchId } = useParams();
  const [params] = useSearchParams();
  const examFlow=useFocusedExam();
  const grade = classId === 'neet' && ['11','12'].includes(params.get('grade')) ? Number(params.get('grade')) : null;
  const gradeQuery = grade ? `?grade=${grade}` : '';
  const { data, progress, enrolled, enroll, leave, user, localPreview, questionsDeferred, progressActions } = useHub();
  const batch = data.batches.find((b) => b.id === batchId && b.classId === classId);
  const course = findCourse(data, classId);
  const subjects = useMemo(() => {
    if (!batch) return [];
    const ids = new Set(batchSubjects(data, batch).map((s) => s.id));
    const tree = buildTree(data, classId).filter((s) => ids.has(s.id));
    return (batch.subjectIds || []).map((id) => tree.find((s) => s.id === id)).filter(Boolean).map(s => grade ? { ...s, chapters: s.chapters.filter(c => !c.grade || c.grade === grade) } : s);
  }, [data, batch, classId, grade]);
  const topicIds = useMemo(() => new Set(subjects.flatMap((s) => s.chapters.flatMap((c) => c.topics.map((t) => t.id)))), [subjects]);
  const topics = useMemo(() => subjects.flatMap((s) => s.chapters.flatMap((c) => c.topics.map((t) => ({ ...t, subjectId: s.id })))), [subjects]);
  const recent = useMemo(() => {
    const stamp = (id) => (progress[id] && progress[id].lastStudiedAt && progress[id].lastStudiedAt.toMillis ? progress[id].lastStudiedAt.toMillis() : 0);
    return topics.filter((t) => stamp(t.id)).sort((a, b) => stamp(b.id) - stamp(a.id)).slice(0, 5);
  }, [topics, progress]);
  if (!batch || !course) return <NotFound what="batch" />;
  if (classId === 'neet' && batchTrackKey(batch) === 'neet-pyq-series') return (
    <div className="ap-stack" style={{gap:16}}>
      {!examFlow.examOpen && <><nav className="ap-crumbs" aria-label="Breadcrumb"><Link to="/hub">All courses</Link> / <Link to="/hub/neet">NEET</Link> / <span aria-current="page">Last 10 Years PYQ Series</span></nav>
      <PageHead title="Last 10 Years PYQ Series" /></>}
      <QuitTestDialog flow={examFlow}/><ChapterTests quizMode key={examFlow.examRevision} onOpenTest={examFlow.openExam} hideTestBack={examFlow.examOpen} onQuitRequest={examFlow.requestQuit} pyq localPreview={localPreview} questionsDeferred={questionsDeferred} progressActions={progressActions} chapters={PYQ_EXAM_SESSIONS.map(session => ({...session, id: session.id, title: session.id === '2026-main' ? '2026 NEET' : session.title, topics: subjects.flatMap(s=>s.chapters).find(c=>c.title===session.title && !c.grade)?.topics || []}))} />
    </div>
  );
  if ((batch.importSource === SCHOOL_SOURCE || (classId === 'neet' && ['neet-topic-wise', 'neet-one-shot', 'neet-fast-track', 'neet-chapter-tests', 'neet-rank-booster', 'neet-most-expected'].includes(batchTrackKey(batch)))) && subjects.length === 1) return <Navigate replace to={`/hub/${classId}/${batch.id}/${subjects[0].id}${gradeQuery}`} />;
  const teachers = batchTeachers(data, batch);
  const total = batchProgress(subjects, progress);
  const joined = enrolled.includes(batch.id);
  const next = recent.length ? recent[0] : topics.find((t) => !(progress[t.id] && progress[t.id].completed)) || topics[0];
  const chapters = subjects.flatMap((s) => s.chapters.map((c) => ({ ...c, subject: s })));
  const qs = `?batch=${batch.id}${grade ? `&grade=${grade}` : ''}`;

  return (
    <div className="ap-stack" style={{ gap: 16 }}>
      <nav className="ap-crumbs" aria-label="Breadcrumb"><Link to="/hub">All courses</Link> / <Link to={`/hub/${classId}`}>{course.title}</Link> / <span aria-current="page">{batch.name}</span></nav>
      <PageHead title={grade ? `${batch.name} · Class ${grade}` : batch.name} description={batch.description || ''} />
      {classId === 'neet' && <nav className="ap-neet-grade-selector" aria-label="Choose NEET class">
        {[11, 12].map(classGrade => <Link key={classGrade} className={`ap-btn ap-btn--sm ${grade === classGrade ? 'ap-btn--primary' : 'ap-btn--ghost'}`} aria-current={grade === classGrade ? 'page' : undefined} to={`/hub/${classId}/${batchId}?grade=${classGrade}`}>Class {classGrade}</Link>)}
      </nav>}
      <section className="ap-card ap-panel hub-overview" aria-label="Batch overview">
        {batch.coverUrl && <img className="hub-overview__cover" src={batch.coverUrl} alt="" loading="lazy" />}
        <div className="ap-stack" style={{ gap: 8 }}>
          <p className="ap-muted">{[batch.session && `Session ${batch.session}`, batch.duration && `Duration ${batch.duration}`, `${subjects.length} subjects`, `${topics.length} topics`].filter(Boolean).join(' · ')}</p>
          <ProgressBar percent={total.percent} label={`${batch.name} progress`} />
          <p><strong>{total.done}/{total.total}</strong> topics completed</p>
          <div className="ap-row ap-row--wrap">
            {next && <Link className="ap-btn ap-btn--accent" to={`/hub/topic/${next.id}${qs}`}><Clock size={16} aria-hidden="true" /> {recent.length ? 'Continue learning' : 'Start learning'}</Link>}
            {joined ? <button type="button" className="ap-btn ap-btn--ghost" onClick={() => leave && leave(batch.id).catch(() => {})}>Enrolled. Leave batch</button>
              : (user || localPreview) && enroll ? <button type="button" className="ap-btn ap-btn--primary" onClick={() => enroll(batch.id, classId).catch(() => {})}>Enroll in this batch</button>
              : <Link className="ap-btn ap-btn--primary" to="/login">Log in to enroll</Link>}
          </div>
        </div>
      </section>

      <section aria-label="Subjects">
        <h2><BookOpen size={18} aria-hidden="true" /> Subjects</h2>
        {!subjects.length ? <EmptyState title="No subjects yet">Subjects for this batch will appear once your teachers publish them.</EmptyState> : (
          <div className="ap-grid-3">
            {subjects.map((s) => {
              const sp = subjectProgress(s, progress);
              return (
                <Link key={s.id} to={`/hub/${classId}/${batch.id}/${s.id}${gradeQuery}`} className="ap-card hub-subject">
                  {s.imageUrl && <img src={s.imageUrl} alt="" loading="lazy" className="hub-subject__img" />}
                  <h3>{s.name}</h3>
                  <p className="ap-muted">{s.chapters.length} chapters · {sp.done}/{sp.total} topics</p>
                  <ProgressBar percent={sp.percent} label={`${s.name} progress`} />
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {classId !== 'class-9' && classId !== 'class-10' && <section aria-label="Chapters" className="ap-card ap-panel">
        <h2>Chapters</h2>
        {!chapters.length ? <p className="ap-muted">No chapters published yet.</p> : (
          <ul className="ap-bullets">{chapters.map((c) => <li key={c.id}><Link to={`/hub/${classId}/${batch.id}/${c.subject.id}?chapter=${c.id}${grade ? `&grade=${grade}` : ''}`}>{c.subject.name}: {c.number ? `Chapter ${c.number}: ` : ''}{c.title}</Link></li>)}</ul>
        )}
      </section>}

      <section aria-label="Teachers" className="ap-card ap-panel">
        <h2><Users size={18} aria-hidden="true" /> Teachers</h2>
        {!teachers.length ? <p className="ap-muted">Teachers for this batch will be announced soon.</p> : (
          <ul className="hub-teachers">{teachers.map((t) => (
            <li key={t.id}>{t.photoUrl && <img src={t.photoUrl} alt="" loading="lazy" />}<div><strong>{t.name}</strong>{t.subjects && <div className="ap-muted">{t.subjects}</div>}{t.bio && <p>{t.bio}</p>}</div></li>
          ))}</ul>
        )}
      </section>

      {recent.length > 0 && (
        <section aria-label="Recently studied" className="ap-card ap-panel">
          <h2>Recently studied</h2>
          <ul className="ap-bullets">{recent.filter((t) => topicIds.has(t.id)).map((t) => <li key={t.id}><Link to={`/hub/topic/${t.id}${qs}`}>{t.title}</Link></li>)}</ul>
        </section>
      )}
    </div>
  );
}
