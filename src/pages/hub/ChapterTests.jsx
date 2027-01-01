import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardList, FileText } from 'lucide-react';
import { EmptyState } from '../../components/learn/shared';
import { parseDrive } from '../../cms/drive';
import { usePublishedQuestions } from '../../cms/hooks';
import { reviewedYearPyq } from '../../cms/catalogTracks';
import QuizCards, { chapterQuizRating, chapterQuizFeedback } from './QuizCards';
import TestResultDashboard from './TestResultDashboard';
import TestQuestionFigure from './TestQuestionFigure';
import NEET_BIOLOGY from '../../data/neetBiologyCurriculum.json';
import { buildChapterTestBank, buildRankBoosterBank } from '../../data/neetChapterQuizBank';

export function chapterQuestions(chapter, pyq = false) {
  return (chapter.topics || []).flatMap(topic => (topic.questions || [])
    .filter(q => (pyq ? reviewedYearPyq(q, chapter) : ['practice', 'quiz', undefined].includes(q.set)) && Array.isArray(q.options) && q.options.length === 4 && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < 4)
    .map(q => ({ ...q, topicTitle: topic.title, topicId: topic.id })));
}

export function testResult(questions, answers) {
  const correct = questions.filter(q => answers[q.id] === q.correctIndex).length;
  const wrong = questions.filter(q => answers[q.id] !== undefined && answers[q.id] !== q.correctIndex).length;
  const unanswered = questions.length - correct - wrong;
  const percent = questions.length ? Math.round(correct * 100 / questions.length) : 0;
  return { correct, wrong, unanswered, percent, marks: correct * 4 - wrong, maxMarks: questions.length * 4,
    rating: percent >= 80 ? 'Very good' : percent >= 60 ? 'Good' : percent >= 40 ? 'Average' : 'Poor' };
}

export function ChapterExam({ chapter, questions, onFinish, onQuitRequest, secondsPerQuestion = 0, durationSeconds = 0 }) {
  const [started,setStarted]=useState(!onQuitRequest);
  const [answers, setAnswers] = useState({});
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const totalSeconds=durationSeconds || questions.length*secondsPerQuestion;
  const [deadline,setDeadline]=useState(()=>Date.now()+totalSeconds*1000);
  const [secondsLeft,setSecondsLeft]=useState(totalSeconds);
  const [autoSubmitted,setAutoSubmitted]=useState(false);
  const submitLock=useRef(false);
  const result = useMemo(()=>testResult(questions, answers),[questions,answers]);
  const q=questions[index];
  const submit=useCallback(async (expired=false)=>{
    if(submitLock.current || !questions.length) return;
    submitLock.current=true;
    setAutoSubmitted(expired===true); setSaving(true);
    try { await onFinish?.(result); } catch(e) { setSaveError(true); }
    finally {setDone(true);setSaving(false);setConfirm(false);}
  },[onFinish,questions.length,result]);
  useEffect(()=>{
    if(!started || done || saving || !totalSeconds) return undefined;
    const tick=()=>{
      const remaining=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      setSecondsLeft(remaining);
      if(!remaining) submit(true);
    };
    tick(); const interval=setInterval(tick,250);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearInterval(interval);document.removeEventListener('visibilitychange',tick);};
  },[started,secondsPerQuestion,done,saving,totalSeconds,deadline,submit]);
  if(!questions.length) return <div className="ap-stack"><EmptyState title="Test coming soon">Your teacher has not published the questions for this chapter yet.</EmptyState>{onQuitRequest && <button type="button" className="ap-btn test-quit-button" onClick={onQuitRequest}>Quit test</button>}</div>;
  if (!started) return <section className="ap-card ap-panel ap-stack" aria-label="Test instructions">
    <h2>{chapter.title} - Test Instructions</h2>
    <p><strong>{questions.length} questions</strong> &nbsp; | &nbsp; Maximum marks: <strong>{questions.length*4}</strong>{totalSeconds>0 && <> &nbsp; | &nbsp; Time limit: <strong>{Math.floor(totalSeconds/3600)} hr {Math.floor(totalSeconds/60)%60} min {totalSeconds%60} sec</strong></>}</p>
    <h3>Marking scheme</h3>
    <ul className="ap-bullets">
      <li><strong>+4 marks</strong> for every correct answer.</li>
      <li><strong>-1 mark</strong> for every incorrect answer.</li>
      <li><strong>0 marks</strong> for unanswered questions.</li>
      <li>Score = (correct answers x 4) - incorrect answers.</li>
      <li>Accuracy = correct answers / attempted questions x 100.</li>
    </ul>
    <div className="ap-row ap-row--wrap">
      <button type="button" className="ap-btn ap-btn--primary" onClick={()=>{setDeadline(Date.now()+totalSeconds*1000);setSecondsLeft(totalSeconds);setStarted(true);}}>Start Test</button>
      <button type="button" className="ap-btn test-quit-button" onClick={onQuitRequest}>Quit test</button>
    </div>
  </section>;
  if (done) return <TestResultDashboard title={chapter.title} questions={questions} answers={answers} rating={secondsPerQuestion===40 ? chapterQuizRating(result.correct,questions.length) : result.rating} autoSubmitted={autoSubmitted}
    feedback={secondsPerQuestion===40 ? chapterQuizFeedback(result.correct,questions.length) : result.correct === questions.length ? 'Excellent work! Keep revising and practise timed questions.' : 'Review the questions you missed and focus on accuracy before speed.'}
    onRetry={() => {setStarted(!onQuitRequest);setAnswers({});setIndex(0);setDone(false);setSaveError(false);submitLock.current=false;setAutoSubmitted(false);setDeadline(Date.now()+totalSeconds*1000);setSecondsLeft(totalSeconds);}}>
    <p className="ap-muted">Rank: unavailable until verified comparative student results are available.</p>
    {saveError && <p role="alert">Result could not be saved to your account. Your score is displayed here.</p>}
  </TestResultDashboard>;
  return <section className="ap-card ap-panel ap-stack" aria-label="Chapter test">
    <div className="ap-row ap-row--wrap test-exam-heading"><h2>{chapter.title} – Test</h2>
    {totalSeconds>0 && <span className={'quiz-countdown'+(secondsLeft<=60?' quiz-countdown--urgent':'')} role="timer" aria-label="Time remaining" aria-live="off">Time left: {String(Math.floor(secondsLeft/3600)).padStart(2,'0')}:{String(Math.floor(secondsLeft/60)%60).padStart(2,'0')}:{String(secondsLeft%60).padStart(2,'0')}</span>}</div>
    <p aria-live="polite">Question {index + 1} of {questions.length} · {Object.keys(answers).length} answered</p>
    <fieldset className="ap-question"><legend style={{whiteSpace:'pre-line'}}>{q.question}</legend>
      <TestQuestionFigure diagram={q.diagram} />
      {q.options.map((option,n) => <label key={n} className={'ap-option' + (answers[q.id] === n ? ' is-chosen' : '')}>
        <input type="radio" name={'test-'+q.id} checked={answers[q.id] === n} disabled={saving} onChange={() => {if(submitLock.current)return;if(totalSeconds && Date.now()>=deadline){submit(true);return;}setAnswers(old => ({...old, [q.id]:n}));setConfirm(false);}} /> {String.fromCharCode(65+n)}. {option}
      </label>)}
    </fieldset>
    {!onQuitRequest && <div className="ap-row ap-row--wrap">{questions.map((item,n) => <button type="button" key={item.id} className={'ap-btn ap-btn--sm '+(answers[item.id] !== undefined ? 'ap-btn--primary' : 'ap-btn--ghost')} aria-label={'Go to question '+(n+1)} aria-current={index===n?'step':undefined} onClick={() => {setIndex(n);setConfirm(false);}}>{n+1}</button>)}</div>}
    <div className="ap-row ap-row--wrap"><button className="ap-btn ap-btn--ghost" disabled={index===0} onClick={()=>{setIndex(index-1);setConfirm(false);}}>Previous</button><button className="ap-btn ap-btn--ghost" disabled={index===questions.length-1} onClick={()=>{setIndex(index+1);setConfirm(false);}}>Next</button><button className="ap-btn ap-btn--primary" disabled={saving} onClick={()=>setConfirm(true)}>Submit test</button>{onQuitRequest && <button type="button" className="ap-btn test-quit-button" onClick={onQuitRequest}>Quit test</button>}</div>
    {confirm && <div role="alert" className="ap-stack"><p>Submit now? {result.unanswered} question(s) unanswered. You cannot change answers after submission.</p><div className="ap-row"><button className="ap-btn ap-btn--primary" disabled={saving} onClick={submit}>{saving?'Submitting…':'Confirm submission'}</button><button className="ap-btn ap-btn--ghost" disabled={saving} onClick={()=>setConfirm(false)}>Continue test</button></div></div>}
  </section>;
}

function TestPaper({chapter, questions, localPreview}) {
  const resources = chapter.topics.flatMap(t => t.resources || []).filter(r => r.type === 'Sample Papers' || r.type === 'DPP / Practice PDF');
  const pdfs = resources.map(r => {
    const drive = parseDrive(r.driveUrl);
    if (drive.ok && drive.kind === 'file') return {id:r.id,title:r.title,src:drive.previewUrl};
    try { const url = new URL(r.externalUrl); if(url.protocol === 'https:' && /\.pdf$/i.test(url.pathname)) return {id:r.id,title:r.title,src:url.href+'#toolbar=0&navpanes=0'}; } catch(e) { /* Unpublished or invalid link. */ }
    return null;
  }).filter(Boolean);
  if (pdfs.length) return <section className="ap-card ap-panel ap-stack" aria-label="Test PDF"><h2>{chapter.title} – Test PDF</h2>{pdfs.map(p=><div key={p.id}><h3>{p.title}</h3><iframe title={p.title} src={p.src} style={{width:'100%',minHeight:560,border:0}} /></div>)}</section>;
  if (localPreview && questions.length) return <section className="ap-card ap-panel ap-stack" aria-label="Test PDF preview"><h2>{chapter.title} – Question paper preview</h2><p className="ap-muted">Local preview only. A teacher PDF can be added in Admin → Notes &amp; PDFs → Sample Papers. No download button.</p>{questions.map((q,i)=><div key={q.id}><strong style={{whiteSpace:'pre-line'}}>{i+1}. {q.question}</strong><TestQuestionFigure diagram={q.diagram}/><ol type="A">{q.options.map((o,n)=><li key={n}>{o}</li>)}</ol></div>)}</section>;
  return <EmptyState title="Test PDF coming soon">The teacher has not published a viewable test PDF for this chapter.</EmptyState>;
}

function LocalUploadedReNeet({ chapter, fallback, onQuitRequest, quizMode }) {
  const [draft,setDraft] = useState(null);
  useEffect(()=>{
    let alive = true;
    fetch('/api/local-preview/pyq/' + chapter.id, {cache:'no-store'})
      .then(r=>r.ok ? r.json() : null)
      .then(payload=>{
        if (!alive) return;
        const rows = payload?.questions;
        const valid = Array.isArray(rows) && rows.length>0 && rows.length<=120 && rows.every((q,i)=>q.year===chapter.year && q.examSession===chapter.id && Number.isInteger(q.sourceQuestionNumber) && q.sourceQuestionNumber>0 && (i===0 || q.sourceQuestionNumber>rows[i-1].sourceQuestionNumber) && !!q.question && Array.isArray(q.options) && q.options.length===4 && q.options.every(Boolean) && Number.isInteger(q.correctIndex) && q.correctIndex>=0 && q.correctIndex<4 && !!q.explanation);
        setDraft(valid ? rows : []);
      }).catch(()=>{if(alive) setDraft([]);});
    return ()=>{alive=false;};
  },[chapter.id,chapter.year]);
  if (draft===null) return <p role="status">Loading uploaded paper...</p>;
  if (!draft.length) return <div className="ap-stack">{fallback}{onQuitRequest && <button type="button" className="ap-btn test-quit-button" onClick={onQuitRequest}>Quit test</button>}</div>;
  return <div className="ap-stack">
    {quizMode?<QuizCards questions={draft} chapterMode/>:<ChapterExam chapter={chapter} questions={draft} secondsPerQuestion={40} onQuitRequest={onQuitRequest}/>}
  </div>;
}

function LocalChapterTest({chapter, mode, progressActions, onQuitRequest, quizMode}) {
  const index = NEET_BIOLOGY.findIndex(c=>c.title===chapter.title && Number(c.grade)===Number(chapter.grade));
  const [candidateRows,setCandidateRows] = useState(null);
  useEffect(()=>{
    let alive=true;
    // The localhost-only draft store contains authorized user-supplied files, never production data.
    fetch('/api/local-preview/pyq/2026-chapter-bank-'+String(index).padStart(2,'0'),{cache:'no-store'})
      .then(r=>r.ok ? r.json() : null)
      .then(data=>{ if(alive) setCandidateRows(Array.isArray(data?.questions)?data.questions.filter(q=>q.chapterIndex===index && q.origin==='user-uploaded-exam'):[]); })
      .catch(()=>{if(alive)setCandidateRows([]);});
    return ()=>{alive=false;};
  },[index]);
  if(candidateRows===null) return <p role="status">Preparing chapter test...</p>;
  const questions=buildChapterTestBank(chapter.title,candidateRows);
  if(questions.length!==45) return <EmptyState title="Chapter test needs review">The complete 45-question test is not ready yet.</EmptyState>;
  return <div className="ap-stack">
    {mode==='pdf' ? <TestPaper chapter={chapter} questions={questions} localPreview /> : quizMode ? <QuizCards questions={questions} chapterMode onFinish={(score,total)=>{const topic=chapter.topics[0];if(progressActions&&topic)progressActions.recordAttempt(topic.id,score,total,'quiz').catch(()=>{});}}/> :
      <ChapterExam chapter={chapter} questions={questions} durationSeconds={2100} onQuitRequest={onQuitRequest} onFinish={async result=>{const topic=chapter.topics[0];if(progressActions && topic)await progressActions.recordAttempt(topic.id,result.correct,questions.length,'quiz');}}/>}
  </div>;
}

export default function ChapterTests({chapters, localPreview, progressActions, questionsDeferred, pyq = false, quizMode = false, originalPractice = false, onOpenTest, hideTestBack = false, onQuitRequest, fullSyllabusGrade, fullSyllabusChapters = []}) {
  const [active, setActive] = useState(null);
  const fullGroup = !pyq && [11,12].includes(Number(fullSyllabusGrade)) && fullSyllabusChapters.length
    ? {id:'full-'+fullSyllabusGrade, name:'Complete Class '+fullSyllabusGrade, full:true, chapters:fullSyllabusChapters} : null;
  const rows = fullGroup ? [...chapters,{id:fullGroup.id,title:fullGroup.name,topics:fullGroup.chapters.flatMap(c=>c.topics || []),rankFullGroup:fullGroup}] : chapters;
  const chapter = active && rows.find(c=>c.id===active.id);
  const fetched = usePublishedQuestions(chapter ? chapter.topics.map(t=>t.id) : [], !!questionsDeferred && active?.mode === 'test');
  const label = quizMode ? 'Quiz' : 'Test';
  if (chapter) {
    let questions = chapterQuestions(questionsDeferred ? { ...chapter, topics: chapter.topics.map(t=>({...t,questions:fetched.questions.filter(q=>q.topicId===t.id)})) } : chapter, pyq);
    if(chapter.rankFullGroup) {
      const exact=questions.filter(q=>q.rankGroup===chapter.id);
      questions=exact.length===90?exact:[];
    }
    const record=(score,total)=>{const topic=chapter.topics[0];if(progressActions && topic)return progressActions.recordAttempt(topic.id,score,total,pyq?'pyq':'quiz');};
    const quit=quizMode?undefined:onQuitRequest;
    // Only the explicitly enabled free Chapter-wise series can use the
    // checked-in original practice bank. Never fetch a local draft or label
    // original questions as an actual previous-year paper.
    const useOriginal = originalPractice && quizMode && !pyq && !localPreview && active.mode==='test' && !questions.length &&
      (!questionsDeferred || fetched.status==='ready' || fetched.status==='error');
    if (useOriginal) {
      const bank = chapter.rankFullGroup ? buildRankBoosterBank(chapter.rankFullGroup) : buildChapterTestBank(chapter.title);
      const expected = chapter.rankFullGroup ? 90 : 45;
      if (bank.length===expected && bank.every(q=>q.origin==='original-neet-style')) questions=bank;
    }
    let content;
    if(chapter.rankFullGroup && localPreview) content=<LocalRankBoosterTest key={chapter.id+'-'+active.mode} group={chapter.rankFullGroup} combined={chapter} mode={active.mode} quizMode={quizMode} onQuitRequest={quit}/>;
    else if(localPreview && !pyq && chapter.id.startsWith('preview-neet-chapter-tests-biology')) content=<LocalChapterTest key={chapter.id+'-'+active.mode} chapter={chapter} mode={active.mode} progressActions={progressActions} quizMode={quizMode} onQuitRequest={quit}/>;
    else if(active.mode==='test' && questionsDeferred && fetched.status !== 'ready' && !(useOriginal && questions.length)) content=<QuestionLoad state={fetched}/>;
    else if(active.mode==='test' && pyq && localPreview && process.env.NODE_ENV==='development' && !questions.length) content=<LocalUploadedReNeet key={chapter.id} chapter={chapter} quizMode={quizMode} onQuitRequest={quit} fallback={<EmptyState title={label+' coming soon'}>No uploaded draft or reviewed questions are available for this paper.</EmptyState>}/>;
    else if(active.mode==='pdf' && !quizMode) content=<TestPaper chapter={chapter} questions={questions} localPreview={localPreview}/>;
    else if(quizMode) content=questions.length?<QuizCards key={chapter.id} questions={questions} chapterMode onFinish={(score,total)=>record(score,total)?.catch(()=>{})}/>:<EmptyState title="Quiz coming soon">Your teacher has not published the questions yet.</EmptyState>;
    else if(pyq && !questions.length) content=<div className="ap-stack"><EmptyState title="Test coming soon">Verified Biology PYQs reviewed against the current syllabus have not been published for this paper.</EmptyState>{quit && <button type="button" className="ap-btn test-quit-button" onClick={quit}>Quit test</button>}</div>;
    else content=<ChapterExam key={chapter.id} chapter={chapter} questions={questions} durationSeconds={!pyq&&!chapter.rankFullGroup?2100:0} secondsPerQuestion={pyq?40:chapter.rankFullGroup?45:0} onQuitRequest={quit} onFinish={result=>record(result.correct,questions.length)}/>;
    return <div className="ap-stack">{(quizMode||!(hideTestBack&&active.mode==='test'))&&<button type="button" className="ap-btn ap-btn--ghost" onClick={()=>setActive(null)}>{pyq?'Back to PYQ series':quizMode?'Back to chapter quizzes':'Back to chapter tests'}</button>}{content}</div>;
  }
  return <section className="ap-card hub-chapter"><div className="hub-sheet-scroll"><table className={'hub-sheet'+(quizMode?' hub-quiz-list':'')} aria-label={pyq?"Year-wise PYQ series":quizMode?"Chapter-wise quiz series":"Chapter-wise test series"}><thead><tr><th scope="col">{pyq?"Years":"Chapter"}</th><th scope="col">{label}</th>{!quizMode&&<th scope="col">{pyq?"PDF":"Test PDF"}</th>}</tr></thead><tbody>
    {rows.map(c=><tr key={c.id} className={c.rankFullGroup?'ap-complete-test':undefined}><th scope="row">{c.title}</th><td><button type="button" className="ap-btn ap-btn--sm ap-btn--primary" aria-label={label+': '+c.title} onClick={()=>{if(!quizMode)onOpenTest?.();setActive({id:c.id,mode:'test'});}}><ClipboardList size={16} aria-hidden="true"/> {label}</button></td>{!quizMode&&<td><button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" aria-label={'Test PDF: '+c.title} onClick={()=>setActive({id:c.id,mode:'pdf'})}><FileText size={16} aria-hidden="true"/> View PDF</button></td>}</tr>)}
  </tbody></table></div></section>;
}


export const UNIT_TEST_PLAN = [
  { name: 'Diversity in Living World', grade: 11, numbers: [1,2,3] },
  { name: 'Structural Organisation in Plants', grade: 11, numbers: [5,6] },
  { name: 'Animal Kingdom and Animal Tissues', grade: 11, numbers: [4,7] },
  { name: 'Cell Biology', grade: 11, numbers: [8,9,10] },
  { name: 'Plant Physiology', grade: 11, numbers: [11,12,13] },
  { name: 'Human Physiology – I', grade: 11, numbers: [14,15,16] },
  { name: 'Human Physiology – II', grade: 11, numbers: [17,18,19] },
  { name: 'Reproduction', grade: 12, numbers: [1,2,3] },
  { name: 'Genetics and Evolution', grade: 12, numbers: [4,5,6] },
  { name: 'Human Welfare', grade: 12, numbers: [7,8] },
  { name: 'Biotechnology', grade: 12, numbers: [9,10] },
  { name: 'Ecology', grade: 12, numbers: [11,12,13] },
];

export function buildUnitTests(chapters) {
  const groups = [];
  const basics = UNIT_TEST_PLAN.map((unit,i) => ({...unit,id:'unit-'+(i+1),number:i+1,
    chapters: unit.numbers.map(n=>chapters.find(c=>Number(c.grade)===unit.grade && Number(c.number)===n)).filter(Boolean)}));
  basics.forEach((unit,i)=>{
    groups.push(unit);
    if((i+1)%3===0){
      const units=basics.slice(i-2,i+1);
      groups.push({id:'review-'+((i+1)/3),name:'Review Test '+((i+1)/3),review:true,from:i-1,to:i+1,chapters:units.flatMap(u=>u.chapters)});
    }
    if (i === basics.length-1) groups.push({id:'full-12',name:'Class 12 Full Syllabus Test',full:true,chapters:basics.filter(u=>u.grade===12).flatMap(u=>u.chapters)});
    if (i === 6) groups.push({id:'full-11',name:'Class 11 Full Syllabus Test',full:true,chapters:basics.filter(u=>u.grade===11).flatMap(u=>u.chapters)});
  });
  const allChapters = chapters.filter(c=>[11,12].includes(Number(c.grade))).slice().sort((a,b)=>Number(a.grade)-Number(b.grade)||Number(a.number)-Number(b.number));
  for(let n=1;n<=8;n++) groups.push({id:'full-mock-'+n,name:'Mock Test '+n,full:true,mock:true,chapters:allChapters});
  return groups;
}

function LocalRankBoosterTest({group, combined, mode, onQuitRequest, quizMode}) {
  const [questions,setQuestions]=useState(null);
  const groupId=group.id, syllabusKey=JSON.stringify(group.chapters.map(c=>c.title));
  useEffect(()=>{
    let alive=true;
    const titles=new Set(JSON.parse(syllabusKey));
    fetch('/api/local-preview/pyq/2026-rank-'+groupId,{cache:'no-store'})
      .then(r=>r.ok?r.json():null)
      .then(payload=>{
        const rows=payload?.questions;
        const valid=Array.isArray(rows) && rows.length===90 &&
          rows.every((q,i)=>q.rankGroup===groupId && q.order===i+1 && titles.has(q.topicTitle) && q.question &&
            q.explanation && Array.isArray(q.options) && q.options.length===4 && Number.isInteger(q.correctIndex) && q.correctIndex>=0 && q.correctIndex<4);
        if(alive)setQuestions(valid?rows:[]);
      }).catch(()=>{if(alive)setQuestions([]);});
    return ()=>{alive=false;};
  },[groupId,syllabusKey]);
  if(questions===null)return <p role="status">Loading test...</p>;
  if(questions.length!==90)return <div className="ap-stack"><EmptyState title="Test coming soon">The complete paper is not available yet.</EmptyState>{onQuitRequest && <button type="button" className="ap-btn test-quit-button" onClick={onQuitRequest}>Quit test</button>}</div>;
  return mode==='pdf'?<TestPaper chapter={combined} questions={questions} localPreview/>:quizMode?<QuizCards questions={questions} chapterMode/>:<ChapterExam chapter={combined} questions={questions} secondsPerQuestion={45} onQuitRequest={onQuitRequest}/>;
}
export function UnitTests({chapters, localPreview, questionsDeferred, onOpenTest, onQuitRequest, hideTestBack=false}) {
  const [active,setActive]=useState(null);
  const groups=buildUnitTests(chapters);
  const group=active && groups.find(g=>g.id===active.id);
  const fetched = usePublishedQuestions(group && !group.mock ? group.chapters.flatMap(c=>c.topics.map(t=>t.id)) : [], !!questionsDeferred && !!group && !group.mock && active?.mode === 'test');
  if(group) {
    const title=(group.review || group.full) ? group.name : 'Test '+group.number+' – '+group.name;
    const combined={id:group.id,title,topics:group.mock ? [] : group.chapters.flatMap(c=>c.topics || [])};
    const questions=group.mock ? [] : chapterQuestions(questionsDeferred ? {...combined,topics:combined.topics.map(t=>({...t,questions:fetched.questions.filter(q=>q.topicId===t.id)}))} : combined);
    return <div className="ap-stack">{!(hideTestBack && active.mode==='test') && <button type="button" className="ap-btn ap-btn--ghost" onClick={()=>setActive(null)}>Back to test syllabus</button>}
      {localPreview && process.env.NODE_ENV==='development' ? <LocalRankBoosterTest key={group.id+'-'+active.mode} group={group} combined={combined} mode={active.mode} onQuitRequest={onQuitRequest}/> : active.mode==='test' && questionsDeferred && !group.mock && fetched.status !== 'ready' ? <QuestionLoad state={fetched}/> : active.mode==='test' ? <ChapterExam key={group.id} chapter={combined} questions={questions} secondsPerQuestion={45} onQuitRequest={onQuitRequest}/> : <TestPaper chapter={combined} questions={questions} localPreview={localPreview}/>}
    </div>;
  }
  return <section className="ap-card hub-chapter"><div className="hub-sheet-scroll"><table className="hub-sheet" aria-label="Rank Booster test syllabus"><thead><tr><th scope="col">Syllabus</th><th scope="col">Test</th><th scope="col">Test PDF</th></tr></thead><tbody>
    {groups.map(g=><tr key={g.id} className={g.review?'ap-review-test':g.full && !g.mock?'ap-complete-test':undefined}><th scope="row" style={g.review?{background:'rgba(245,158,11,.12)'}:undefined}><strong>{g.mock ? 'Complete Biology' : g.id === 'full-12' ? 'Complete Class 12' : g.id === 'full-11' ? 'Complete Class 11' : g.review ? g.name+' (Tests '+g.from+'–'+g.to+')' : g.name}</strong>{g.full ? null : <ul className="ap-bullets">{g.chapters.map(c=><li key={c.id}>{c.title} <small className="ap-muted">(Class {c.grade})</small></li>)}</ul>}{g.chapters.length===0 && <small className="ap-muted">Chapter records coming soon.</small>}</th><td><button type="button" className="ap-btn ap-btn--sm ap-btn--primary" onClick={()=>{onOpenTest?.();setActive({id:g.id,mode:'test'});}}>{(g.review || g.full)?g.name:'Test '+g.number}</button></td><td><button type="button" className="ap-btn ap-btn--sm ap-btn--ghost" aria-label={'Test PDF: '+g.name} onClick={()=>setActive({id:g.id,mode:'pdf'})}><FileText size={16} aria-hidden="true"/> View PDF</button></td></tr>)}
  </tbody></table></div></section>;
}

function QuestionLoad({state}) {
  return state.status === 'error' ? <EmptyState title="Questions could not load" action={<button onClick={state.retry}>Retry</button>}/> : <p role="status">Loading questions.</p>;
}
