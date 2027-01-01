import React, { useMemo, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ClipboardList, FileText, HelpCircle, PlayCircle, Search, MessageCircleQuestion, NotebookPen } from 'lucide-react';
import { findCourse, buildTree, chapterProgress, subjectProgress, batchProgress, splitQuestions } from '../../cms/model';
import { PageHead, ProgressBar, EmptyState } from '../../components/learn/shared';
import { useHub } from './HubContext';
import { parseYouTube, youTubeWatchUrl } from '../../cms/youtube';
import { batchCatalogType } from '../../cms/batchCatalog';
import NotFound from '../NotFound';
import ChapterTests, { UnitTests } from './ChapterTests';
import {useFocusedExam, QuitTestDialog} from './FocusedExamExit';
import { SCHOOL_SOURCE } from '../../cms/schoolCurriculum';
import { batchTrackKey, orderTopicWiseChapters } from '../../cms/catalogTracks';
import '../../styles/hub.css';

/** Step 4: a subject's chapters as an expandable tracker (batch > subject > chapters > topics). */
export default function HubSubject() {
  const { classId, batchId, subjectId } = useParams();
  const { data, progress, progressActions, enrolled = [], enroll, leave, user, localPreview, questionsDeferred } = useHub();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const examFlow=useFocusedExam();
  const {examOpen,examRevision}=examFlow;
  const [open, setOpen] = useState(() => (params.get('chapter') ? { [params.get('chapter')]: true } : {}));
  const batch = data.batches.find((b) => b.id === batchId && b.classId === classId);
  const course = findCourse(data, classId);
  const inBatch = !!batch && (batch.subjectIds || []).includes(subjectId);
  const tree = useMemo(() => buildTree(data, classId), [data, classId]);
  const batchTree = useMemo(() => (batch ? tree.filter((s) => (batch.subjectIds || []).includes(s.id)) : []), [tree, batch]);
  const subject = batchTree.find((s) => s.id === subjectId);
  if (!batch || !course || !inBatch || !subject) return <NotFound what="subject" />;
  if (classId === 'neet' && batchTrackKey(batch) === 'neet-pyq-series') return <Navigate replace to={"/hub/neet/" + batch.id} />;

  if (classId === 'neet' && batchTrackKey(batch) === 'neet-rank-booster') return (
    <div className="ap-stack" style={{gap:16}}>
      {!examOpen && <><nav className="ap-crumbs" aria-label="Breadcrumb"><Link to="/hub">All courses</Link> / <Link to="/hub/neet">NEET</Link> / <span aria-current="page">{batch.name}</span></nav>
      <PageHead title={batch.name} description="12 unit tests, 4 reviews, 2 class-wise full syllabus tests and 8 complete NEET Biology mocks." /></>}
      <QuitTestDialog flow={examFlow}/><UnitTests key={examRevision} chapters={subject.chapters} localPreview={localPreview} questionsDeferred={questionsDeferred} onOpenTest={examFlow.openExam} onQuitRequest={examFlow.requestQuit} hideTestBack={examOpen}/>
    </div>
  );
  const hasGrades = classId === 'neet' && subject.chapters.some(c => c.grade === 11 || c.grade === 12);
  const linkedGrade = subject.chapters.find(c => c.id === params.get('chapter'))?.grade;
  const selectedGrade = Number(params.get('grade')) === 12 ? 12 : Number(params.get('grade')) === 11 ? 11 : linkedGrade || 11;
  const switchGrade = (grade) => { const next = new URLSearchParams(params); next.set('grade', String(grade)); next.delete('chapter'); setParams(next); setOpen({}); };
  const needle = q.trim().toLowerCase();
  const chapterPool = hasGrades && !needle ? subject.chapters.filter(c => c.grade === selectedGrade || (!c.grade && selectedGrade === 11)) : subject.chapters;
  const filtering = !!needle;
  const chapters = orderTopicWiseChapters(chapterPool, batchTrackKey(batch))
    .map((c) => ({ ...c, shown: c.topics.filter((t) => (!needle || t.title.toLowerCase().includes(needle) || c.title.toLowerCase().includes(needle))) }))
    .filter((c) => c.shown.length || !needle);
  const isOpen = (c, i) => (filtering ? true : open[c.id] !== undefined ? open[c.id] : batch.importSource === SCHOOL_SOURCE || i === 0);
  const setAll = (value) => setOpen(Object.fromEntries(subject.chapters.map((c) => [c.id, value])));
  const sp = subjectProgress(subject, progress);
  const bp = batchProgress(batchTree, progress);

  const school = batch.importSource === SCHOOL_SOURCE;
  const hideChapterNumbers = classId === 'neet' && ['neet-topic-wise','neet-one-shot','neet-fast-track','neet-most-expected'].includes(batchTrackKey(batch));
  const testSeries = classId === 'neet' && batchTrackKey(batch) === 'neet-chapter-tests';
  const chapterWise = testSeries || school || (classId === 'neet' && ['neet-one-shot', 'neet-fast-track', 'neet-most-expected'].includes(batchTrackKey(batch)));
  const directChapterSheet = (chapterWise || (classId === 'neet' && batchTrackKey(batch) === 'neet-topic-wise')) && batchTree.length === 1;
  const mostExpected = classId === 'neet' && batchTrackKey(batch) === 'neet-most-expected';
  const quizLast = classId === 'neet' && ['neet-one-shot', 'neet-fast-track'].includes(batchTrackKey(batch));
  const notesFirst = quizLast || (classId === 'neet' && batchTrackKey(batch) === 'neet-topic-wise');
  const sheetHeader = school => (<thead><tr><th scope="col">Done</th><th scope="col">{school ? 'Chapter' : 'Topic / Subtopic'}</th><th scope="col"><span className="hub-col-label hub-col-youtube"><PlayCircle size={15} aria-hidden="true" />YouTube</span></th>{notesFirst && <th scope="col"><span className="hub-col-label hub-col-notes"><FileText size={15} aria-hidden="true" />Notes</span></th>}{!mostExpected && !quizLast && <th scope="col"><span className="hub-col-label hub-col-practice"><HelpCircle size={15} aria-hidden="true" />Quiz</span></th>}{!mostExpected && <th scope="col"><span className="hub-col-label hub-col-dpp"><ClipboardList size={15} aria-hidden="true" />DPP</span></th>}{!notesFirst && <th scope="col"><span className="hub-col-label hub-col-notes"><FileText size={15} aria-hidden="true" />Notes</span></th>}{!quizLast && <th scope="col"><span className="hub-col-label"><NotebookPen size={15} aria-hidden="true" />My notes</span></th>}{!mostExpected && !quizLast && <th scope="col"><span className="hub-col-label hub-col-ai"><MessageCircleQuestion size={15} aria-hidden="true" />AI Tutor</span></th>}{quizLast && <th scope="col"><span className="hub-col-label hub-col-practice"><HelpCircle size={15} aria-hidden="true" />Quiz</span></th>}</tr></thead>);
  const topicRow = (c, t, school) => {
                    const p = progress[t.id] || {};
                    const { practice, dpp, pyq } = splitQuestions(t.questions);
                    const dppCount = t.dpps.length + c.dpps.length + dpp.length;
                    const base = `/hub/topic/${t.id}?batch=${batch.id}${hasGrades ? `&grade=${c.grade || selectedGrade}` : ''}`;
                    const video = t.lectures.map(l => parseYouTube(l.youtubeVideoId)).find(v => v.ok);
                    const coursePaid = data.courses.some(course => course.id === classId && course.free === false);
                    const direct = video && !coursePaid && batchCatalogType(batch, data.courses) === 'free';
                    const isPyq = batch.catalogKey === 'neet-pyq-series';
                    const practiceCount = isPyq ? pyq.length : practice.length;
                    const tutorLink = `/tutor?topic=${encodeURIComponent(t.title)}&subject=${encodeURIComponent(subject.name)}&level=${encodeURIComponent(course.title)}`;
                    return <tr key={t.id}>
                      <td><button type="button" role="checkbox" aria-checked={!!p.completed} aria-label={`Mark ${t.title} complete`} disabled={!progressActions} className={`hub-check ${p.completed ? 'is-on' : ''}`} onClick={() => progressActions.setCompleted(t.id, !p.completed).catch(() => {})} /></td>
                      <th scope="row"><Link className="hub-topic__name" to={base}>{mostExpected ? t.title : school ? (hideChapterNumbers ? c.title : `Chapter ${c.number}: ${c.title}`) : t.title}</Link></th>
                      <td>{direct ? <a className="hub-sheet-action hub-youtube" aria-label={`Video lectures: ${t.lectures.length}`} href={youTubeWatchUrl(video.id)} target="_blank" rel="noopener noreferrer"><span className="hub-youtube-logo" aria-hidden="true"><svg viewBox="0 0 22 16" width="22" height="16"><rect width="22" height="16" rx="4" fill="currentColor" /><path d="M9 4.5L15 8L9 11.5Z" fill="white" /></svg></span><span className="ap-sr-only">YouTube</span></a> : <Link className="hub-sheet-action hub-youtube" aria-label={`Video lectures: ${t.lectures.length}`} to={`${base}&tab=lecture`} title={video ? 'Open lecture without bypassing access controls' : 'Video coming soon'}>{video ? <PlayCircle size={17} aria-hidden="true" /> : <span className="hub-youtube-logo" aria-hidden="true"><svg viewBox="0 0 22 16" width="22" height="16"><rect width="22" height="16" rx="4" fill="currentColor" /><path d="M9 4.5L15 8L9 11.5Z" fill="white" /></svg></span>} <span className="ap-sr-only">{video ? 'Watch' : 'YouTube'}</span>{!video && <span className="hub-pending-dot" aria-label="Not published" title="Video not published yet" />}</Link>}</td>
                      {notesFirst && <td><Link className="hub-sheet-action hub-sheet-notes" to={`${base}&tab=notes`}><FileText size={17} aria-hidden="true" /><span className="ap-sr-only">PDF notes</span></Link></td>}
                      {!mostExpected && !quizLast && <td><Link className="hub-sheet-action hub-sheet-practice" to={`${base}&tab=${isPyq ? 'pyq' : 'practice'}`}><HelpCircle size={17} aria-hidden="true" /><span className="ap-sr-only">{isPyq ? 'PYQ' : 'Quiz'}{practiceCount ? ` (${practiceCount})` : ''}</span></Link></td>}
                      {!mostExpected && <td><Link className="hub-sheet-action hub-sheet-dpp" aria-label={`DPP: ${dppCount}`} to={`${base}&tab=dpp`}><ClipboardList size={17} aria-hidden="true" /><span className="ap-sr-only">DPP{dppCount ? ` (${dppCount})` : ''}</span></Link></td>}
                      {!notesFirst && <td><Link className="hub-sheet-action hub-sheet-notes" to={`${base}&tab=notes`}><FileText size={17} aria-hidden="true" /><span className="ap-sr-only">PDF notes</span></Link></td>}
                      {!quizLast && <td><Link className="hub-sheet-action hub-sheet-personal" to={`${base}&tab=mine`}><NotebookPen size={17} aria-hidden="true" /><span className="ap-sr-only">Edit note</span></Link></td>}
                      {!mostExpected && !quizLast && <td><Link className="hub-sheet-action hub-sheet-ai" to={tutorLink}><MessageCircleQuestion size={17} aria-hidden="true" /><span className="ap-sr-only">Try with AI Tutor</span></Link></td>}
                      {quizLast && <td><Link className="hub-sheet-action hub-sheet-practice" to={`${base}&tab=${isPyq ? 'pyq' : 'practice'}`}><HelpCircle size={17} aria-hidden="true" /><span className="ap-sr-only">{isPyq ? 'PYQ' : 'Quiz'}{practiceCount ? ` (${practiceCount})` : ''}</span></Link></td>}
                    </tr>;

  };
  return (
    <div className="ap-stack" style={{ gap: 16 }}>
      {!(testSeries && examOpen) && <>
      <nav className="ap-crumbs" aria-label="Breadcrumb">
        <Link to="/hub">All courses</Link> / <Link to={`/hub/${classId}`}>{course.title}</Link> / {directChapterSheet ? <span>{batch.name}</span> : <Link to={`/hub/${classId}/${batch.id}${hasGrades ? `?grade=${selectedGrade}` : ''}`}>{batch.name}</Link>} / <span aria-current="page">{subject.name}</span>
      </nav>
      <PageHead title={chapterWise ? batch.name : subject.name} description={testSeries ? 'Pick a chapter to practise a quiz.' : subject.description || 'Open a chapter to see its topics. Each topic has its own lecture, notes, DPP and practice.'}>{directChapterSheet && (enrolled.includes(batch.id) ? <button type="button" className="ap-btn ap-btn--ghost" onClick={() => leave && leave(batch.id).catch(() => {})}>Enrolled. Leave batch</button> : (user || localPreview) && enroll ? <button type="button" className="ap-btn ap-btn--primary" onClick={() => enroll(batch.id, classId).catch(() => {})}>Enroll in this batch</button> : !school ? <Link className="ap-btn ap-btn--primary" to="/login">Log in to enroll</Link> : null)}</PageHead>
      <section className="ap-card ap-panel hub-summary" aria-label="Progress">
        <div><strong>{subject.name}</strong><span className="ap-muted"> {sp.done}/{sp.total} topics</span><ProgressBar percent={sp.percent} label={`${subject.name} progress`} /></div>
        <div><strong>{batch.name}</strong><span className="ap-muted"> {bp.done}/{bp.total} topics</span><ProgressBar percent={bp.percent} label={`${batch.name} progress`} /></div>
      </section>

      <div className="ap-tabs hub-subjects" role="group" aria-label="Subjects in this batch">
        {batchTree.map((s) => <Link key={s.id} className="ap-tab" aria-current={s.id === subjectId ? 'page' : undefined} to={`/hub/${classId}/${batch.id}/${s.id}${hasGrades || params.get('grade') ? `?grade=${selectedGrade}` : ''}`}>{s.name}</Link>)}
      </div>

      {hasGrades && <nav className="ap-row ap-row--wrap hub-grade-switch" aria-label="NEET Biology class">
        {[11, 12].map(grade => <button key={grade} type="button" className="ap-chip" aria-pressed={selectedGrade === grade} onClick={() => switchGrade(grade)}>Class {grade} ({subject.chapters.filter(c => c.grade === grade).length} chapters)</button>)}
      </nav>}
      <div className="ap-filters hub-filters">
        <div className="ap-search"><Search size={16} aria-hidden="true" /><input type="search" className="ap-input" placeholder={hasGrades ? chapterWise ? 'Search Class 11 & 12 Biology chapters' : 'Search Class 11 & 12 Biology (e.g. mitochondria)' : 'Search topics or chapters'} aria-label="Search topics or chapters" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {!chapterWise && <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={() => setAll(true)}>Expand all</button>}
        {!chapterWise && <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={() => setAll(false)}>Collapse all</button>}
      </div>

      </>}
      {testSeries && <QuitTestDialog flow={examFlow}/>}
      {!chapters.length ? (
        <EmptyState title={filtering ? 'No topics match your search' : 'No chapters yet'}>{filtering ? 'Try a different word.' : `${subject.name} chapters are coming soon.`}</EmptyState>
      ) : testSeries ? (
        <ChapterTests quizMode originalPractice key={selectedGrade+'-'+examRevision} chapters={chapters} fullSyllabusGrade={selectedGrade} fullSyllabusChapters={subject.chapters.filter(c=>Number(c.grade)===selectedGrade)} localPreview={localPreview} questionsDeferred={questionsDeferred} progressActions={progressActions} onOpenTest={examFlow.openExam} hideTestBack={examOpen} onQuitRequest={examFlow.requestQuit} />
      ) : chapterWise ? (
        <section className="ap-card hub-chapter"><div className="hub-sheet-scroll"><table className="hub-sheet" style={mostExpected ? { minWidth: 520 } : undefined} aria-label={mostExpected ? "Most Expected Questions chapter study sheet" : "One Shot chapter study sheet"}>{sheetHeader(true)}<tbody>{chapters.flatMap(c => c.shown.map(t => topicRow(c, t, true)))}</tbody></table></div></section>
      ) : chapters.map((c, i) => {
        const pr = chapterProgress(c, progress);
        const expanded = isOpen(c, i);
        return (
          <section key={c.id} className="ap-card hub-chapter">
            <button type="button" className="hub-chapter__head" aria-expanded={expanded} aria-controls={`ch-${c.id}`} onClick={() => setOpen((o) => ({ ...o, [c.id]: !expanded }))}>
              <ChevronDown size={18} aria-hidden="true" className={expanded ? 'is-open' : ''} />
              <span className="hub-chapter__title">{hasGrades && needle && c.grade ? `Class ${c.grade} · ` : ''}{!hideChapterNumbers && c.number ? `Chapter ${c.number}: ` : ''}{c.title}</span>
              <span className="hub-chapter__count">{pr.done}/{pr.total} topics completed</span>
            </button>
            <ProgressBar percent={pr.percent} label={`${c.title} progress`} />
            {expanded && (
              <div id={`ch-${c.id}`} className="hub-sheet-scroll">
                {c.shown.length ? <table className="hub-sheet" aria-label={`${c.title} topic study sheet`}>
                  {sheetHeader(false)}
                  <tbody>{c.shown.map(t => topicRow(c, t, false))}</tbody>
                </table> : <p className="ap-muted hub-empty">Topics are coming soon.</p>}
              </div>
            )}
            {expanded && c.dpps.length > 0 && (
              <div className="hub-chapter__dpp">
                <strong>Chapter DPP:</strong>{' '}
                {c.dpps.map((d) => <a key={d.id} href={d.driveUrl || d.externalUrl} target="_blank" rel="noopener noreferrer">{d.title}</a>).reduce((a, b) => [a, ' · ', b])}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
