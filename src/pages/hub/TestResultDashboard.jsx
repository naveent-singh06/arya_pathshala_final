import React, { useState } from 'react';
import TestQuestionFigure from './TestQuestionFigure';

/** Shared post-submission review. Never mounted during an exam. */
export default function TestResultDashboard({ title, questions, answers, rating, feedback, autoSubmitted = false, onRetry, retryLabel = 'Retake test', resultRef, children }) {
  const [filter, setFilter] = useState(null);
  const rows = questions.map((question, index) => {
    const chosen = answers[question.id];
    const status = chosen === undefined ? 'unanswered' : chosen === question.correctIndex ? 'correct' : 'incorrect';
    return { question, index, chosen, status };
  });
  const counts = Object.fromEntries(['correct','incorrect','unanswered'].map(status => [status, rows.filter(r=>r.status===status).length]));
  const attempted = counts.correct + counts.incorrect;
  const choices = [['all','All questions',questions.length],['correct','Correct',counts.correct],['incorrect','Incorrect',counts.incorrect],['unanswered','Unanswered',counts.unanswered]];
  const filtered = filter === 'all' ? rows : rows.filter(r => r.status === filter);
  const accuracy = attempted ? Math.round(counts.correct * 100 / attempted) : 0;
  const topics = [...new Set(rows.filter(r=>r.status!=='correct').map(({question:q})=>q.syllabusTopic ? q.syllabusChapter+' - '+q.syllabusTopic : null).filter(Boolean))];
  const answerText = (q, i) => i === undefined ? 'Not answered' : String.fromCharCode(65+i)+'. '+q.options[i];
  return <section className="ap-card ap-panel ap-stack test-dashboard" aria-label="Test result" tabIndex={-1} ref={resultRef}>
    <h2>Test result: {title}</h2>
    <h3>Your result: {counts.correct} out of {questions.length}</h3>
    {autoSubmitted && <p role="status">Time is up. Your test was automatically submitted.</p>}
    <div className="test-dashboard-stats">
      <div><span>NEET marks (+4 / -1)</span><strong>{counts.correct * 4 - counts.incorrect}/{questions.length * 4}</strong></div>
      <div><span>Attempted</span><strong>{attempted}/{questions.length}</strong></div>
      <div><span>Attempt accuracy</span><strong>{accuracy}%</strong></div>
      <div><span>Performance</span><strong>{rating}</strong></div>
    </div>
    <p>{counts.correct} correct · {counts.incorrect} incorrect · {counts.unanswered} unanswered</p>
    {feedback && <p>{feedback}</p>}
    {children}
    {topics.length>0 && <><h3>Topics to improve</h3><ul>{topics.map(t=><li key={t}>{t}</li>)}</ul></>}
    <h3>Question analysis</h3>
    <p className="ap-muted">Select a category to review the questions, your answers, correct answers and explanations.</p>
    <div className="test-dashboard-filters" role="group" aria-label="Review questions">
      {choices.map(([key,label,count])=><button type="button" key={key} aria-pressed={filter===key} className={'ap-btn test-dashboard-filter test-dashboard-filter--'+key+(filter===key?' is-active':'')} onClick={()=>setFilter(key)}>{label} ({count})</button>)}
    </div>
    {filter && <section aria-label="Question analysis" className="ap-stack">
      <h3>{choices.find(c=>c[0]===filter)[1]} review</h3>
      {!filtered.length && <p>No questions in this category.</p>}
      {filtered.map(({question:q,index,chosen,status})=><article key={q.id} className="ap-card ap-panel ap-stack test-review-question" aria-label={'Question '+(index+1)}>
        <h4>Question {index+1} <span className={'test-review-status test-review-status--'+status}>{status}</span></h4>
        <p style={{whiteSpace:'pre-line'}}>{q.question}</p>
        <TestQuestionFigure diagram={q.diagram}/>
        <ol type="A">{q.options.map((o,n)=><li key={n}>{o}</li>)}</ol>
        <p><strong>Your answer:</strong> {answerText(q,chosen)}</p>
        <p><strong>Correct answer:</strong> {answerText(q,q.correctIndex)}</p>
        {q.explanation && <div className="ap-explain"><strong>Explanation</strong><p>{q.explanation}</p></div>}
      </article>)}
    </section>}
    <button type="button" className="ap-btn ap-btn--ghost" onClick={onRetry}>{retryLabel}</button>
  </section>;
}
