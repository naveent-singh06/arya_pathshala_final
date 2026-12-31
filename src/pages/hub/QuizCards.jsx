import React, { useState } from 'react';
import { CheckCircle2, XCircle, Lightbulb, RotateCcw } from 'lucide-react';

/** Free, immediate-feedback topic practice; no answers are sent to the server. */
export default function QuizCards({ questions, onFinish }) {
  const [answers, setAnswers] = useState({});
  const [expanded, setExpanded] = useState({});
  const answered = questions.filter(q => answers[q.id] !== undefined).length;
  const score = questions.filter(q => answers[q.id] === q.correctIndex).length;
  const finished = answered === questions.length;

  function choose(q, index) {
    if (answers[q.id] !== undefined) return;
    const next = { ...answers, [q.id]: index };
    setAnswers(next);
    if (questions.every(item => next[item.id] !== undefined)) {
      onFinish?.(questions.filter(item => next[item.id] === item.correctIndex).length, questions.length);
    }
  }

  return (
    <section className="ap-quiz" aria-label="Topic quiz">
      <div className="ap-card quiz-overview" aria-live="polite">
        <strong>Quiz · {questions.length} questions</strong>
        <span>{answered}/{questions.length} answered · {score} correct</span>
        <progress max={questions.length} value={answered} aria-label="Quiz progress" />
      </div>
      {questions.map((q, i) => {
        const selected = answers[q.id];
        const answeredQuestion = selected !== undefined;
        const showExplanation = !!expanded[q.id];
        return (
          <fieldset key={q.id} className="ap-card ap-question quiz-card">
            <legend><span className="quiz-number">{i + 1}</span><span>{q.question}</span></legend>
            <div className="ap-options">
              {q.options.map((option, n) => {
                const correct = answeredQuestion && n === q.correctIndex;
                const incorrect = answeredQuestion && selected === n && n !== q.correctIndex;
                return (
                  <label key={n} className={'ap-option quiz-option' + (correct ? ' is-right' : incorrect ? ' is-wrong' : '')}>
                    <strong>{String.fromCharCode(65+n)})</strong>
                    <input type="radio" name={'quiz-'+q.id} checked={selected === n} disabled={answeredQuestion} onChange={() => choose(q,n)} />
                    <span>{option}</span>
                    {correct && <CheckCircle2 size={22} aria-label="Correct option" />}
                    {incorrect && <XCircle size={22} aria-label="Incorrect option" />}
                  </label>
                );
              })}
            </div>
            {answeredQuestion && <p className={'quiz-feedback ' + (selected === q.correctIndex ? 'is-right' : 'is-wrong')} role="status">{selected === q.correctIndex ? 'Correct answer!' : 'Incorrect answer. The correct option is ' + String.fromCharCode(65+q.correctIndex) + '.'}</p>}
            <div className="quiz-actions">
              <button type="button" className="ap-btn ap-btn--primary" disabled={!answeredQuestion} aria-expanded={showExplanation} onClick={() => setExpanded(old => ({...old,[q.id]:!showExplanation}))}><Lightbulb size={18} aria-hidden="true" /> {showExplanation ? 'Hide Explanation' : 'View Explanation'}</button>
              {!answeredQuestion && <span className="ap-muted">Choose an answer to unlock the explanation.</span>}
            </div>
            {showExplanation && <div className="ap-explain"><strong>Answer: {String.fromCharCode(65+q.correctIndex)}. {q.options[q.correctIndex]}</strong><p>{q.explanation}</p></div>}
          </fieldset>
        );
      })}
      {finished && <section className="ap-card ap-score quiz-result" aria-label="Quiz result" role="status">
        <h2>Your result: {score} out of {questions.length}</h2>
        <p><strong>{Math.round(score / questions.length * 100)}%</strong> accuracy · {score} correct · {questions.length-score} incorrect</p>
        <p>{score === questions.length ? 'Excellent! All answers are correct.' : score / questions.length >= 0.8 ? 'Great work! Review the answer you missed.' : score / questions.length >= 0.6 ? 'Good effort. Review the explanations and try again.' : 'Keep practising. Read the explanations and try again.'}</p>
        <button type="button" className="ap-btn ap-btn--ghost" onClick={() => {setAnswers({});setExpanded({});}}><RotateCcw size={16} aria-hidden="true" /> Retry quiz</button>
      </section>}
    </section>
  );
}
