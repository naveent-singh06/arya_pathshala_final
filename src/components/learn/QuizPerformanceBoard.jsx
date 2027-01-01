import React from 'react';

export function quizPerformance(correct, total) {
  const score = total > 0 ? Math.max(0, Math.min(100, correct * 100 / total)) : 0;
  const percent = Math.floor(score * 10) / 10;
  if (score >= 90) return { percent, rating: 'Excellent', tone: 'excellent', feedback: 'Excellent performance! Keep practising consistently to become a topper.' };
  if (score >= 80) return { percent, rating: 'Very Good', tone: 'very-good', feedback: 'Very good work! Step up your efforts and practise regularly to achieve 100% accuracy.' };
  if (score >= 60) return { percent, rating: 'Good', tone: 'good', feedback: 'Good performance! Work harder and practise more to achieve 100% accuracy and excel in your exam.' };
  if (score >= 50) return { percent, rating: 'Average', tone: 'average', feedback: 'Revise your weaker topics and practise regularly to improve your accuracy.' };
  return { percent, rating: 'Need Improvement', tone: 'improve', feedback: 'Study the basic concepts of your weak topics and practise more to improve your performance.' };
}

export default function QuizPerformanceBoard({ correct, total }) {
  const { percent, rating, tone, feedback } = quizPerformance(correct, total);
  return <div className={'quiz-performance quiz-performance--' + tone} aria-label="Performance analysis">
    <div className="quiz-performance__heading"><strong>Performance analysis</strong><span>{percent}% score</span></div>
    <progress max={100} value={percent} aria-label="Quiz score percentage" />
    <h3>{rating}</h3>
    <p>{feedback}</p>
  </div>;
}
