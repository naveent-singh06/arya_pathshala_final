import React from 'react';
import { ExternalLink, BookOpen, FlaskConical, Image as ImageIcon, Search } from 'lucide-react';
import { getStudyResources } from './studyResources';
import { findBiologyTopic, topicReading } from './biologyTopicReading';
import styles from './Tutor.module.css';

const descriptions = {
  photosynthesis:'Sunlight, water and carbon dioxide help plants form carbohydrates; oxygen is released.',
  mitochondria:'Outer membrane, folded inner membrane (cristae), matrix, mitochondrial DNA and ribosomes.',
  cells:'Prokaryotic cells have a nucleoid; eukaryotic cells have a membrane-bound nucleus and organelles.',
  membrane:'A simplified channel illustrates net movement down a concentration gradient.',
  dna:'Simplified DNA with complementary A–T and G–C base pairs, not to scale.',
  atom:'Schematic helium atom with a nucleus and electron cloud; not literal electron paths.',
  quadratic:'Example graph of y = x², not necessarily the specific equation in the question.',
};
export function TopicIllustration({ visual, title }) {
  const description = descriptions[visual];
  if (!description) return null;
  return <figure className={styles.studyFigure}>
    <figcaption><ImageIcon size={17} aria-hidden="true"/> <strong>{title} · visual guide</strong></figcaption>
    <img className={styles.studySvg} src={'/assets/tutor-visuals/' + visual + '.svg'} alt={description} loading="lazy" decoding="async"/>
    <small>{description} Simplified illustration.</small>
  </figure>;
}
export function ConceptDiagram({ diagram }) {
  return <figure className={styles.studyFigure}>
    <figcaption><ImageIcon size={17} aria-hidden="true"/> <strong>{diagram.title}</strong></figcaption>
    <ol className={diagram.type === 'flow' ? styles.diagramFlow : styles.diagramCompare} aria-label="AI-generated concept diagram">
      {diagram.nodes.map((n,i)=><li key={i}><strong>{n.label}</strong><span>{n.detail}</span></li>)}
    </ol><small>AI-generated concept diagram · verify with your textbook.</small>
  </figure>;
}
export default function StudyExtras({ question, subject }) {
  const {topic, links, books, googleUrl}=getStudyResources(question,subject);
  const row = ['general','biology',undefined].includes(subject) ? findBiologyTopic(question) : null;
  const reading = row ? topicReading(row.title,row.chapter,row.grade) : null;
  return <section className={styles.studyExtras} aria-label="Visual learning and resources">
    {topic?.visual && <TopicIllustration visual={topic.visual} title={topic.title}/>}
    <details className={styles.studyResources} open={topic ? true : undefined}>
      <summary><BookOpen size={18} aria-hidden="true"/> <strong>{topic ? 'Explore this topic' : 'Explore learning resources'}</strong></summary>
      <p className={styles.studyHint}>Start with NCERT, then Exemplar and relevant visuals or simulations. These are study recommendations, not live web citations.</p>
      <div className={styles.sourceGrid}>{links.map(r=><a className={styles.sourceCard} key={r.url} href={r.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        <span className={styles.sourceKind}>{r.kind === 'Interactive simulation' ? <FlaskConical size={15} aria-hidden="true"/> : <BookOpen size={15} aria-hidden="true"/>}{r.kind}</span>
        <strong>{r.label}</strong><span>{r.publisher} <ExternalLink size={14} aria-hidden="true"/></span>
      </a>)}</div>
      {reading && <div className={styles.sourceGrid}><a className={styles.sourceCard} href={reading.textbook} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><strong>Find NCERT: {row.title}</strong><span>Class {row.grade} · {row.chapter}</span></a><a className={styles.sourceCard} href={reading.extra} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><strong>{reading.exactExtra ? 'Read this section' : 'Find illustrated reading for this topic'}</strong><span>OpenStax Biology 2e</span></a></div>}
      {googleUrl && <a className={styles.studySearch} href={googleUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><Search size={16} aria-hidden="true"/> Search this topic on Google <ExternalLink size={14} aria-hidden="true"/></a>}
    </details>
    {books.length > 0 && <details className={styles.studyResources}>
      <summary><BookOpen size={18} aria-hidden="true"/> <strong>Optional reference books · NEET / JEE-level practice</strong></summary>
      <p className={styles.studyHint}>NCERT remains the first source. Use these books for extra concepts and practice at your level. Publisher links only; book contents are not imported into the AI.</p>
      {reading && <div className={styles.sourceGrid}>{reading.books.map(b=><a key={b.url} className={styles.sourceCard} href={b.topicUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><strong>Find {row.title} in {b.label}</strong><span>Search legal book previews (availability varies)</span></a>)}</div>}
      <div className={styles.sourceGrid}>{books.map(r=><a className={styles.sourceCard} key={r.url} href={r.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><span className={styles.sourceKind}><BookOpen size={15} aria-hidden="true"/> {r.kind}</span><strong>{r.label}</strong><span>{r.publisher} <ExternalLink size={14} aria-hidden="true"/></span></a>)}</div>
    </details>}
  </section>;
}
