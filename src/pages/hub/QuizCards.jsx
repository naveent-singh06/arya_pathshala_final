import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Lightbulb, RotateCcw } from 'lucide-react';
import TestResultDashboard from './TestResultDashboard';

export function chapterQuizRating(score, total) {
  if (score === total && total > 0) return 'Excellent Performance';
  if (score >= Math.ceil(total * 19 / 25)) return 'Very Good Performance';
  if (score >= Math.ceil(total * 10 / 25)) return 'Average Performance';
  return 'Poor Performance';
}
export function chapterQuizFeedback(score, total) {
  const rating=chapterQuizRating(score,total);
  if(rating==='Excellent Performance') return 'Excellent work! All answers are correct. Keep revising and attempt timed practice.';
  if(rating==='Very Good Performance') return 'Very good! Review the questions you missed and strengthen those concepts.';
  if(rating==='Average Performance') return 'Review the incorrect answers, revise the chapter concepts, and retry the quiz.';
  return 'You need improvement. Study the basic concepts of this chapter deeply, reread NCERT, review every explanation, and practise again.';
}
/** Free, immediate-feedback topic practice; no answers are sent to the server. */
export default function QuizCards({ questions, onFinish, chapterMode = false, pyqMode = false, localUploadedPaper = false }) {
  const [answers, setAnswers] = useState({});
  const [expanded, setExpanded] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const timed = pyqMode || Boolean(localUploadedPaper);
  const totalSeconds = timed ? questions.length * 40 : 0;
  const [deadline, setDeadline] = useState(() => Date.now() + totalSeconds * 1000);
  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const submissionLock = useRef(false);
  const resultRef = useRef(null);
  useEffect(() => { if (submitted) resultRef.current?.focus(); }, [submitted]);
  const answered = questions.filter(q => answers[q.id] !== undefined).length;
  const score = questions.filter(q => answers[q.id] === q.correctIndex).length;
  const wrong = answered - score;
  const unanswered = questions.length - answered;

  const submit = useCallback((expired = false) => {
    if (submissionLock.current || !questions.length) return;
    submissionLock.current = true;
    setAutoSubmitted(expired === true);
    setSubmitted(true);
    onFinish?.(score, questions.length);
  }, [score, questions.length, onFinish]);

  useEffect(() => {
    if (!timed || submitted || !totalSeconds) return undefined;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (!remaining) submit(true);
    };
    tick();
    const interval = setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', tick); };
  }, [timed, submitted, totalSeconds, deadline, submit]);

  function choose(q, index) {
    if (submissionLock.current || (!timed && answers[q.id] !== undefined)) return;
    if (timed && Date.now() >= deadline) { submit(true); return; }
    const next = { ...answers, [q.id]: index };
    setAnswers(next);

  }

  function retry() {
    setAnswers({}); setExpanded({}); submissionLock.current=false;
    setAutoSubmitted(false); setDeadline(Date.now()+totalSeconds*1000);
    setSecondsLeft(totalSeconds); setSubmitted(false);
  }

  if (timed && submitted) return <TestResultDashboard title={localUploadedPaper || 'Year-wise PYQ'} questions={questions} answers={answers}
    rating={chapterQuizRating(score,questions.length)} feedback={chapterQuizFeedback(score,questions.length)}
    autoSubmitted={autoSubmitted} onRetry={retry} retryLabel="Retry quiz" resultRef={resultRef} />;

  return (
    <section className="ap-quiz" aria-label={timed ? 'Year-wise PYQ test' : 'Topic quiz'}>
      <div className={'ap-card quiz-overview' + (timed && !submitted ? ' quiz-overview--timed' : '')} aria-live="polite">
        <strong>{timed ? 'Test' : 'Quiz'} · {questions.length} questions</strong>
        <span>{answered}/{questions.length} answered</span>
        {timed && !submitted && <span className={'quiz-countdown' + (secondsLeft <= 60 ? ' quiz-countdown--urgent' : '')} role="timer" aria-label="Time remaining" aria-live="off">Time left: {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:{String(secondsLeft % 60).padStart(2, '0')}</span>}
        <progress max={questions.length} value={answered} aria-label="Quiz progress" />
        {!submitted && <button type="button" className="ap-btn ap-btn--primary" disabled={!questions.length} onClick={submit}>Submit now</button>}
      </div>
      {questions.map((q, i) => {
        const selected = answers[q.id];
        const answeredQuestion = selected !== undefined;
        const showExplanation = !timed && (submitted || (chapterMode ? answeredQuestion : !!expanded[q.id]));
        return (
          <fieldset key={q.id} className="ap-card ap-question quiz-card">
            <legend><span className="quiz-number">{i + 1}</span><span style={{whiteSpace: 'pre-line'}}>{q.question}</span></legend>
            {localUploadedPaper && <p className="ap-muted">{localUploadedPaper} - Biology</p>}
            {pyqMode && <p className="ap-muted">{q.year} NEET Biology · {q.syllabusChapter} · {q.source}</p>}
            {chapterMode && q.origin === 'original-neet-style' && <p className="ap-muted" style={{margin:'8px 0'}}>{q.pattern === 'single-answer' ? 'NEET-style MCQ' : q.pattern} - Original practice</p>}
            {chapterMode && q.diagram?.kind === 'concept-map' && <figure aria-label="Concept map with missing labels A and B" style={{margin:'12px 0',display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:12}}>
              {q.diagram.nodes.map(node=><div key={node.id} style={{display:'grid',justifyItems:'center',gap:6,padding:10,border:'1px solid var(--ap-line)',borderRadius:10}}><strong style={{background:'#f7a928',color:'#17120c',borderRadius:6,padding:'6px 18px'}}>Box {node.id}: ?</strong><span aria-hidden="true" style={{fontSize:'1.5rem'}}>↓</span><div style={{border:'1px solid var(--ap-line)',padding:10,borderRadius:8,textAlign:'center'}}>{node.description}</div></div>)}
            </figure>}
            <div className="ap-options">
              {q.options.map((option, n) => {
                const correct = !timed && (answeredQuestion || submitted) && n === q.correctIndex;
                const incorrect = !timed && answeredQuestion && selected === n && n !== q.correctIndex;
                return (
                  <label key={n} className={'ap-option quiz-option' + (correct ? ' is-right' : incorrect ? ' is-wrong' : timed && selected === n ? ' is-chosen' : '')}>
                    <strong>{String.fromCharCode(65+n)})</strong>
                    <input type="radio" name={'quiz-'+q.id} checked={selected === n} disabled={(!timed && answeredQuestion) || submitted} onChange={() => choose(q,n)} />
                    <span>{option}</span>
                    {correct && <CheckCircle2 size={22} aria-label="Correct option" />}
                    {incorrect && <XCircle size={22} aria-label="Incorrect option" />}
                  </label>
                );
              })}
            </div>
            {!timed && answeredQuestion && <p className={'quiz-feedback ' + (selected === q.correctIndex ? 'is-right' : 'is-wrong')} role="status">{selected === q.correctIndex ? 'Correct answer!' : 'Incorrect answer. The correct option is ' + String.fromCharCode(65+q.correctIndex) + '.'}</p>}
            {!timed && !chapterMode && !submitted && <div className="quiz-actions">
              <button type="button" className="ap-btn ap-btn--primary" disabled={!answeredQuestion} aria-expanded={showExplanation} onClick={() => setExpanded(old => ({...old,[q.id]:!showExplanation}))}><Lightbulb size={18} aria-hidden="true" /> {showExplanation ? 'Hide Explanation' : 'View Explanation'}</button>
              {!answeredQuestion && <span className="ap-muted">Choose an answer to unlock the explanation.</span>}
            </div>}
            {!timed && chapterMode && !submitted && !answeredQuestion && <p className="ap-muted">Choose an answer to see the explanation.</p>}
            {showExplanation && <div className="ap-explain"><strong>Answer: {String.fromCharCode(65+q.correctIndex)}. {q.options[q.correctIndex]}</strong><p>{q.explanation}</p></div>}
          </fieldset>
        );
      })}
      {!submitted && <div className="ap-card ap-panel ap-stack"><p>{answered} answered · {unanswered} unanswered</p><button type="button" className="ap-btn ap-btn--primary" disabled={!questions.length} onClick={submit}>Submit quiz</button></div>}
      {submitted && <section className="ap-card ap-score quiz-result" aria-label="Quiz result" role="status" ref={resultRef} tabIndex={-1}>
        <h2>Your result: {score} out of {questions.length}</h2>
        {autoSubmitted && <p role="status">Time is up. Your quiz was automatically submitted.</p>}
        <p><strong>{Math.round(score / questions.length * 100)}%</strong> accuracy · {score} correct · {wrong} incorrect · {unanswered} unanswered</p>
        {chapterMode ? <><h3>{chapterQuizRating(score, questions.length)}</h3><p>{chapterQuizFeedback(score, questions.length)}</p></> : <p>{score === questions.length ? 'Excellent! All answers are correct.' : score / questions.length >= 0.8 ? 'Great work! Review the answer you missed.' : score / questions.length >= 0.6 ? 'Good effort. Review the explanations and try again.' : 'Keep practising. Read the explanations and try again.'}</p>}
        {pyqMode && score < questions.length && <><h3>Topics to improve</h3><ul>{[...new Set(questions.filter(q=>answers[q.id]!==q.correctIndex).map(q=>q.syllabusChapter + " - " + q.syllabusTopic))].map(topic=><li key={topic}>{topic}</li>)}</ul></>}
        <button type="button" className="ap-btn ap-btn--ghost" onClick={() => {retry();}}><RotateCcw size={16} aria-hidden="true" /> Retry quiz</button>
      </section>}
    </section>
  );
}
