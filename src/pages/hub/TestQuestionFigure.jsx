import React from 'react';

export default function TestQuestionFigure({diagram}) {
  if (diagram?.kind !== 'label-sequence' || !Array.isArray(diagram.nodes)) return null;
  return <figure className="chapter-test-figure" aria-label="Original NCERT-concept schematic">
    <div className="chapter-test-figure-flow">
      {diagram.nodes.map((label,i)=><React.Fragment key={i}>
        {i>0 && <svg viewBox="0 0 40 20" className="chapter-test-figure-arrow" aria-hidden="true"><path d="M1 10 H32 L24 3 M32 10 L24 17" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"/></svg>}
        <div className={'chapter-test-figure-node'+(label==='X'?' is-missing':'')}>{label==='X'?'X ?':label}</div>
      </React.Fragment>)}
    </div>
    <figcaption className="ap-muted">Original NCERT-concept schematic</figcaption>
  </figure>;
}
