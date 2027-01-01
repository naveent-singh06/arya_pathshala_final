import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, Download, ListChecks } from 'lucide-react';
import { buildTree, flatTopics, findCourse, difficultyLabel, splitQuestions, resourceLink } from '../../cms/model';
import QuestionRunner from './QuestionRunner';
import QuizCards from './QuizCards';
import { batchTrackKey } from '../../cms/catalogTracks';
import { usePublishedQuestions } from '../../cms/hooks';
import { youTubeWatchUrl } from '../../cms/youtube';
import { parseDrive } from '../../cms/drive';
import { DEMO_CELL_TOPIC_ID, DEMO_CELL_NOTES_URL } from '../../cms/cellShowcase';
import { loadNote, saveNote, deleteNote } from '../../cms/userData';
import { Tabs, TabPanel, EmptyState } from '../../components/learn/shared';
import { useHub } from './HubContext';
import TrackedPlayer, { PlainPlayer } from '../../engagement/TrackedPlayer';
import { monitoringForLecture } from '../../engagement/monitoring';
import FaceTrackerPanel from '../../engagement/faceTracker/FaceTrackerPanel';
import DemoNotice from '../../engagement/faceTracker/DemoNotice';
import LocalTrackerDemo from '../../engagement/faceTracker/LocalTrackerDemo';
import LocalCameraCheck from '../../engagement/faceTracker/LocalCameraCheck';
import LocalPreviewPlayer from '../../engagement/LocalPreviewPlayer';
import { cameraFeatureEnabled } from '../../engagement/faceTracker/cameraAdapter';
import { createPlaybackBus } from '../../engagement/playbackBus';
import { auth } from '../../components/Login/firebase';
import NotFound from '../NotFound';
import '../../styles/hub.css';

// Load the markdown renderer and notes generator only for the study tab.
const BiologyTopicStudy = lazy(() => import('./BiologyTopicStudy'));

const TABS = [
  { id: 'lecture', label: 'Video lecture' },
  { id: 'notes', label: 'Notes, revision & quiz' },
  { id: 'dpp', label: 'DPP' },
  { id: 'practice', label: 'Quiz' },
  { id: 'pyq', label: 'PYQ' },
  { id: 'quiz', label: 'Topic quiz' },
  { id: 'mine', label: 'My notes' },
];

const getToken = () => (auth && auth.currentUser ? auth.currentUser.getIdToken() : Promise.resolve(null));

function Lectures({ lectures, data, enrolled, signedIn, localPreview, presentationDemo, presenterUser }) {
  const [i, setI] = useState(0);
  const bus = useMemo(() => createPlaybackBus(), [lectures.length ? lectures[Math.min(i, lectures.length - 1)].id : '']); // eslint-disable-line react-hooks/exhaustive-deps
  if (!lectures.length) return <EmptyState title="Lecture coming soon">The video for this topic has not been published yet.</EmptyState>;
  const l = lectures[Math.min(i, lectures.length - 1)];
  // Free or unclassified courses (and anything an admin has not switched on) keep the ordinary player.
  const showcase = presentationDemo && l.demo === true && l.youtubeVideoId === "Hh_hNQIMCp0";
  const tracked = !showcase && signedIn && monitoringForLecture(data, l, enrolled).allowed;
  return (
    <div className="ap-stack" style={{ gap: 12 }}>
      {tracked
        ? <TrackedPlayer key={l.id} lecture={l} getToken={getToken} onPlayback={bus.emit} />
        : (localPreview || showcase) ? <div className="hub-demo-video-row"><div className="hub-demo-video-main"><LocalPreviewPlayer key={l.id} lecture={l} persistLocal={!!localPreview} /></div>{l.youtubeVideoId === "Hh_hNQIMCp0" && (localPreview || presenterUser) && <LocalCameraCheck key={l.id} presenterUser={showcase ? presenterUser : null} />}</div> : <PlainPlayer lecture={l} />}
      {signedIn && <DemoNotice key={`demo-${l.id}`} lecture={l} getToken={getToken} />}
      {tracked && <p className="ap-muted">Your watch time for this lecture is saved to your account. {cameraFeatureEnabled() ? 'The camera is used only if you choose to start camera tracking below.' : 'No camera is used.'}</p>}
      {tracked && <FaceTrackerPanel key={l.id} lecture={l} getToken={getToken} playbackBus={bus} />}
      <h2>{l.title}</h2>
      <p className="ap-muted">{[l.teacherName && `Taught by ${l.teacherName}`, l.duration && `Duration ${l.duration}`].filter(Boolean).join(' · ')}</p>
      {l.description && <p>{l.description}</p>}
      <p className="ap-muted">If the video does not play, its owner may have turned off embedding.</p>
      <a className="ap-btn ap-btn--accent" style={{ justifySelf: 'start' }} href={youTubeWatchUrl(l.youtubeVideoId)} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> Watch lecture on YouTube</a>
      {lectures.length > 1 && (
        <ol className="hub-playlist" aria-label="Lectures in this topic">
          {lectures.map((x, n) => <li key={x.id}><button type="button" className={`ap-btn ap-btn--sm ${n === i ? 'ap-btn--primary' : 'ap-btn--ghost'}`} aria-current={n === i} onClick={() => setI(n)}>{n + 1}. {x.title}</button></li>)}
        </ol>
      )}
    </div>
  );
}

function Notes({ resources }) {
  const [viewing, setViewing] = useState(null);
  if (!resources.length) return <EmptyState title="Notes coming soon">The notes, revision material and quiz for this topic have not been published yet.</EmptyState>;
  return (
    <ul className="hub-res">
      {resources.map((r) => {
        const d = parseDrive(r.driveUrl);
        const link = resourceLink(r);
        if (!link) return null;
        const isQuiz = r.type === 'Quiz';
        return (
          <li key={r.id} className="ap-card ap-panel">
            <h3>{r.title}</h3>
            <p className="ap-muted">{r.type}{r.updatedAt && r.updatedAt.toDate ? ` · Updated ${r.updatedAt.toDate().toLocaleDateString()}` : ''}</p>
            {r.description && <p>{r.description}</p>}
            <div className="ap-row ap-row--wrap">
              {link.internal
                ? <Link className="ap-btn ap-btn--primary ap-btn--sm" to={link.href}><ListChecks size={16} aria-hidden="true" /> Take the quiz</Link>
                : <a className="ap-btn ap-btn--primary ap-btn--sm" href={link.href} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> {isQuiz ? 'Open the quiz' : d.ok ? 'Open in Google Drive' : 'Open link'}</a>}
              {d.ok && <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" aria-expanded={viewing === r.id} onClick={() => setViewing(viewing === r.id ? null : r.id)}>{viewing === r.id ? 'Hide viewer' : 'Read here'}</button>}
              {r.demo && r.externalUrl === DEMO_CELL_NOTES_URL && <a className="ap-btn ap-btn--ghost ap-btn--sm" href={r.externalUrl} download="cell-notes.pdf"><Download size={16} aria-hidden="true" /> Download demo PDF</a>}
              {d.ok && d.downloadUrl && <a className="ap-btn ap-btn--ghost ap-btn--sm" href={d.downloadUrl} target="_blank" rel="noopener noreferrer"><Download size={16} aria-hidden="true" /> Download</a>}
            </div>
            {d.ok && viewing === r.id && (
              <>
                <div className="adm-pdf"><iframe title={r.title} src={d.previewUrl} /></div>
                <p className="ap-muted">If you see a sign-in or "access denied" page, this file is not shared with students yet. Tell your teacher, or use "Open in Google Drive".</p>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Practice({ questions, onAttempt, attempts, last, set, chapterMode }) {
  if (!questions.length) return <EmptyState title="Questions coming soon">{set === 'dpp' ? 'Question-based DPP' : 'Practice questions'} for this topic have not been published yet.</EmptyState>;
  if (set === 'practice') return <QuizCards questions={questions} onFinish={onAttempt} chapterMode={chapterMode} />;
  return <QuestionRunner key={set} idPrefix={set} questions={questions} attempts={attempts} last={last} onFinish={onAttempt} />;
}

function Dpp({ topicDpps, chapterDpps, questions, progress, onAttempt }) {
  const links = [...topicDpps, ...chapterDpps];
  return (
    <div className="ap-stack" style={{ gap: 14 }}>
      {!links.length && !questions.length && <EmptyState title="DPP coming soon">The daily practice problems for this topic have not been published yet.</EmptyState>}
      {links.length > 0 && (
        <ul className="hub-res">
          {links.map((d) => {
            const dr = d.driveUrl ? parseDrive(d.driveUrl) : null;
            return (
              <li key={d.id} className="ap-card ap-panel">
                <h3>{d.title}</h3>
                <p className="ap-muted">{d.topicId ? 'Topic DPP' : 'Chapter DPP'}{d.dueDate ? ` · Due ${d.dueDate}` : ''}</p>
                {d.instructions && <p>{d.instructions}</p>}
                <div className="ap-row ap-row--wrap">
                  <a className="ap-btn ap-btn--primary ap-btn--sm" href={d.driveUrl || d.externalUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> {d.driveUrl ? 'Open DPP in Google Drive' : 'Open practice link'}</a>
                  {dr && dr.ok && dr.downloadUrl && <a className="ap-btn ap-btn--ghost ap-btn--sm" href={dr.downloadUrl} target="_blank" rel="noopener noreferrer"><Download size={16} aria-hidden="true" /> Download</a>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {questions.length > 0 && (
        <section className="ap-stack" style={{ gap: 10 }} aria-label="DPP questions">
          <h3>DPP questions</h3>
          <p className="ap-muted">Attempted: {progress.dppAttempts || 0} time(s){progress.dppLastScore !== undefined ? ` · Last score ${progress.dppLastScore}/${progress.dppLastTotal}` : ''}</p>
          <Practice set="dpp" questions={questions} onAttempt={onAttempt} attempts={0} last={null} />
        </section>
      )}
    </div>
  );
}

function MyNotes({ user, topicId }) {
  const [text, setText] = useState('');
  const [state, setState] = useState('loading');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let live = true;
    setState('loading');
    if (!user) {
      setState('signedout');
      return undefined;
    }
    loadNote(user.uid, topicId)
      .then((t) => live && (setText(t), setState('ready')))
      .catch(() => live && setState('error'));
    return () => { live = false; };
  }, [user, topicId]);
  if (state === 'signedout') return <EmptyState title="Log in to keep your own notes" action={<Link className="ap-btn ap-btn--primary" to="/login">Log in</Link>}>Your notes are private and saved to your account.</EmptyState>;
  if (state === 'loading') return <p className="ap-muted" role="status">Loading your notes…</p>;
  if (state === 'error') return <p className="adm-err" role="alert">Your notes could not be loaded. Try again later.</p>;
  const act = async (fn, ok) => {
    try { await fn(); setMsg(ok); } catch (e) { setMsg('Could not save. Try again.'); }
  };
  return (
    <div className="ap-stack" style={{ gap: 10 }}>
      <label htmlFor="my-notes"><strong>Your personal notes</strong> <span className="ap-muted">(only you can see these, separate from your teacher's notes)</span></label>
      <textarea id="my-notes" className="ap-input" rows={8} maxLength={8000} value={text} onChange={(e) => { setText(e.target.value); setMsg(''); }} />
      <div className="ap-row ap-row--wrap">
        <button type="button" className="ap-btn ap-btn--primary" onClick={() => act(() => saveNote(user.uid, topicId, text), 'Saved.')} disabled={!text.trim()}>Save notes</button>
        <button type="button" className="ap-btn ap-btn--ghost" onClick={() => act(async () => { await deleteNote(user.uid, topicId); setText(''); }, 'Notes deleted.')}>Delete notes</button>
        {msg && <span role="status" className="ap-muted">{msg}</span>}
      </div>
    </div>
  );
}

function PyqSection({ questions, progress, onAttempt }) {
  const [year, setYear] = useState('');
  const years = [...new Set(questions.map((q) => q.year).filter(Number.isInteger))].sort((a,b) => b-a);
  const pool = year ? questions.filter((q) => q.year === Number(year)) : questions;
  if (!questions.length) return <EmptyState title="PYQ Series coming soon">Verified previous-year questions for this topic have not yet been published. No sample question is presented as a real PYQ.</EmptyState>;
  return <div className="ap-stack"><label>Exam year <select className="ap-input" value={year} onChange={(e) => setYear(e.target.value)}><option value="">All years</option>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
    <Practice key={year} set="pyq" questions={pool} attempts={progress.pyqAttempts || 0} last={progress.pyqLastScore !== undefined ? { score: progress.pyqLastScore, total: progress.pyqLastTotal } : null} onAttempt={onAttempt} />
  </div>;
}

function LocalNotes({ initial, onSave }) {
  const [value, setValue] = useState(initial);
  const [message, setMessage] = useState('');
  return <div className="ap-stack">
    <p className="ap-muted">Local preview only. These notes stay in this browser.</p>
    <label htmlFor="local-preview-notes">Practice personal notes</label>
    <textarea id="local-preview-notes" className="ap-input" rows={8} maxLength={8000} value={value} onChange={(e) => { setValue(e.target.value); setMessage(''); }} />
    <button className="ap-btn ap-btn--primary" onClick={async () => { try { await onSave(value); setMessage('Saved locally.'); } catch (e) { setMessage('Could not save locally.'); } }}>Save local notes</button>
    {message && <p role="status">{message}</p>}
  </div>;
}

export default function HubTopic() {
  const { topicId } = useParams();
  const [params, setParams] = useSearchParams();
  const { data, user, isAdmin, progress, progressActions, enrolled, localPreview, notes, savePreviewNote, questionsDeferred } = useHub();
  const topic = data.topics.find((t) => t.id === topicId);
  const tree = useMemo(() => (topic ? buildTree(data, topic.classId) : []), [data, topic]);
  const subject = tree.find((s) => s.id === (topic && topic.subjectId));
  const topicGrade = subject?.chapters.find(ch => ch.id === topic?.chapterId)?.grade;
  const selectedGrade = topicGrade || (['11','12'].includes(params.get('grade')) ? Number(params.get('grade')) : null);
  const flat = useMemo(() => flatTopics(selectedGrade && subject ? { ...subject, chapters: subject.chapters.filter(c => !c.grade || c.grade === selectedGrade) } : subject), [subject, selectedGrade]);
  const full = flat.find((t) => t.id === topicId);
  const idx = flat.findIndex((t) => t.id === topicId);
  const requestedTab = params.get('tab');
  const p = progress[topicId] || {};
  const batchParam = params.get('batch');
  const fetchedQuestions = usePublishedQuestions([topicId], !!questionsDeferred && !!topic);

  useEffect(() => {
    if (progressActions && topic) progressActions.visit(topic.id, topic.title).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicId, !!progressActions]);

  if (!topic || !full) return <NotFound what="topic" />;
  const chapter = subject.chapters.find((c) => c.id === topic.chapterId);
  const course = findCourse(data, topic.classId);
  const batch = data.batches.find((b) => b.classId === topic.classId && (b.subjectIds || []).includes(subject.id) && (!batchParam || b.id === batchParam))
    || data.batches.find((b) => b.classId === topic.classId && (b.subjectIds || []).includes(subject.id));
  const qs = batch ? `?batch=${batch.id}${selectedGrade ? `&grade=${selectedGrade}` : ''}` : '';
  const { practice, dpp, pyq, quiz } = splitQuestions(questionsDeferred ? fetchedQuestions.questions : full.questions);
  const biologyStudy = topic.classId === 'neet' && /biology/i.test(subject.name);
  const tabs = biologyStudy ? [{id:'study',label:'Study & understand'}, ...TABS] : TABS;
  const tab = tabs.some((t) => t.id === requestedTab) ? requestedTab : batch?.catalogKey === 'neet-pyq-series' ? 'pyq' : batch?.catalogKey === 'neet-practice' ? 'practice' : biologyStudy ? 'study' : 'lecture';
  const dppCount = full.dpps.length + dpp.length + chapter.dpps.length;
  const presentationDemo = topicId === DEMO_CELL_TOPIC_ID && topic.demo === true && topic.importSource === "local-curriculum-v1";
  const subjectUrl = batch ? `/hub/${topic.classId}/${batch.id}/${subject.id}?chapter=${topic.chapterId}` : `/hub/${topic.classId}`;

  return (
    <div className="ap-stack" style={{ gap: 16 }}>
      <nav className="ap-crumbs" aria-label="Breadcrumb">
        <Link to="/hub">All courses</Link> / <Link to={`/hub/${topic.classId}`}>{course ? course.title : topic.classId}</Link>
        {batch && <> / <Link to={`/hub/${topic.classId}/${batch.id}`}>{batch.name}</Link></>} / <Link to={subjectUrl}>{subject.name}</Link> / <span aria-current="page">{topic.title}</span>
      </nav>
      <header className="ap-lecturehead">
        <h1>{topic.title}</h1>
        <p className="ap-muted">{subject.name}{chapter ? `, ${chapter.number ? `Chapter ${chapter.number}: ` : ''}${chapter.title}` : ''} · {difficultyLabel(topic.difficulty)}</p>
        {topic.description && <p>{topic.description}</p>}
        {presentationDemo && <Link className="ap-btn ap-btn--ghost" to={`/tutor?topic=${encodeURIComponent(topic.title)}&subject=${encodeURIComponent(subject.name)}&level=${encodeURIComponent(course?.title || "NEET")}`}>Try with AI Tutor</Link>}
      </header>
      <div className="ap-navrow">
        {idx > 0 ? <Link className="ap-btn ap-btn--ghost" to={`/hub/topic/${flat[idx - 1].id}${qs}`}><ChevronLeft size={18} aria-hidden="true" /> Previous topic</Link> : <button type="button" className="ap-btn ap-btn--ghost" disabled><ChevronLeft size={18} aria-hidden="true" /> Previous topic</button>}
        <button type="button" className={`ap-btn ${p.completed ? 'ap-btn--ghost' : 'ap-btn--accent'}`} aria-pressed={!!p.completed} disabled={!progressActions} title={progressActions ? undefined : 'Log in to track progress'} onClick={() => progressActions.setCompleted(topicId, !p.completed)}><CheckCircle2 size={18} aria-hidden="true" /> {p.completed ? 'Completed. Undo' : 'Mark as completed'}</button>
        {idx < flat.length - 1 ? <Link className="ap-btn ap-btn--primary" to={`/hub/topic/${flat[idx + 1].id}${qs}`}>Next topic <ChevronRight size={18} aria-hidden="true" /></Link> : <button type="button" className="ap-btn ap-btn--primary" disabled>Next topic <ChevronRight size={18} aria-hidden="true" /></button>}
      </div>
      <Tabs tabs={tabs.map((t) => ({ ...t, label: `${t.label}${t.id === 'lecture' ? ` (${full.lectures.length})` : t.id === 'notes' ? ` (${full.resources.length})` : t.id === 'practice' ? ` (${practice.length})` : t.id === 'pyq' ? ` (${pyq.length})` : t.id === 'quiz' ? ` (${quiz.length})` : t.id === 'dpp' ? ` (${dppCount})` : ''}` }))} active={tab} onChange={(id) => setParams((old) => { const next = new URLSearchParams(old); next.set('tab', id); return next; }, { replace: true })} label="Topic sections" />
      <TabPanel id={tab}>
        {questionsDeferred && ['practice','quiz','pyq','dpp'].includes(tab) && fetchedQuestions.status !== 'ready' ? (fetchedQuestions.status === 'error' ? <EmptyState title="Questions could not load" action={<button onClick={fetchedQuestions.retry}>Retry</button>}/> : <p role="status">Loading questions.</p>) : <>
        {tab === 'study' && biologyStudy && <Suspense fallback={<p role="status">Loading topic notes…</p>}><BiologyTopicStudy key={topicId} topic={topic} chapter={chapter} user={user} /></Suspense>}
        {tab === 'lecture' && <><Lectures lectures={full.lectures} data={data} enrolled={enrolled} signedIn={!!user} localPreview={localPreview} presentationDemo={presentationDemo} presenterUser={presentationDemo && isAdmin ? user : null} />{(presentationDemo || (localPreview && topicId === 'preview-neet-topic-wise-biology-chapter-2-cell-topic-3')) && <LocalTrackerDemo key={topicId} presentation={presentationDemo} />}</>}
        {tab === 'notes' && <Notes resources={full.resources} />}
        {tab === 'dpp' && <Dpp key={topicId} topicDpps={full.dpps} chapterDpps={chapter.dpps} questions={dpp} progress={p} onAttempt={(s, t) => progressActions && progressActions.recordAttempt(topicId, s, t, 'dpp').catch(() => {})} />}
        {tab === 'practice' && <Practice key={topicId} set="practice" questions={practice} chapterMode={topic.classId === 'neet' && ['neet-one-shot','neet-fast-track','neet-most-expected'].includes(batchTrackKey(batch))} attempts={p.attempts || 0} last={p.lastScore !== undefined ? { score: p.lastScore, total: p.lastTotal } : null} onAttempt={(s, t) => progressActions && progressActions.recordAttempt(topicId, s, t).catch(() => {})} />}
        {tab === 'pyq' && <PyqSection key={topicId} questions={pyq} progress={p} onAttempt={(s,t) => progressActions && progressActions.recordAttempt(topicId,s,t,'pyq').catch(() => {})} />}
        {tab === 'quiz' && <Practice key={`quiz-${topicId}`} set="quiz" questions={quiz} attempts={p.quizAttempts || 0} last={p.quizLastScore !== undefined ? { score: p.quizLastScore, total: p.quizLastTotal } : null} onAttempt={(s,t) => progressActions && progressActions.recordAttempt(topicId,s,t,'quiz').catch(() => {})} />}
        {tab === 'mine' && (localPreview ? <LocalNotes key={topicId} initial={notes[topicId] || ''} onSave={(value) => savePreviewNote(topicId, value)} /> : <MyNotes user={user} topicId={topicId} />)}
        </>}
      </TabPanel>
    </div>
  );
}
