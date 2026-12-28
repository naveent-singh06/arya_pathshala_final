import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import MarkdownContent from '../../components/Tutor/MarkdownContent';
import { TopicIllustration } from '../../components/Tutor/StudyExtras';
import { streamTutorReply } from '../../components/Tutor/tutorApi';
import { topicReading, isMitochondria, MITOCHONDRIA_NOTES } from '../../components/Tutor/biologyTopicReading';

const cache = new Map();
const maxCache = 32;
export default function BiologyTopicStudy({ topic, chapter, user }) {
  const title = topic.title;
  const grade = chapter?.grade;
  const special = isMitochondria(title);
  const reading = topicReading(title, chapter?.title, grade);
  const uid = user?.uid;
  const [language, setLanguage] = useState('english');
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState({ text: '', status: 'idle' });
  const localNotes = special && language === 'english';
  const key = JSON.stringify([uid, topic.id, title, chapter?.title, language]);
  useEffect(() => {
    if (localNotes || !uid) return;
    if (cache.has(key)) { setResult({ text: cache.get(key), status: 'done', key }); return; }
    const controller = new AbortController();
    let active = true;
    setResult({ text: '', status: 'loading', key });
    const timer = setTimeout(async () => {
      let answer = '';
      try {
        const prompt = 'Create concise original NEET Biology revision notes for Class ' + (grade || '11/12') +
          ', chapter: ' + (chapter?.title || 'Biology') + ', exact topic: ' + title +
          '. Start with a simple explanation, key structures and functions, then NCERT-level exam traps and one quick-check question with answer. Include one arya-diagram conceptual flow or comparison that is specific to this topic. Do not make up citations or page numbers.';
        for await (const event of streamTutorReply({ messages: [{role:'user', content:prompt}], subject:'biology', classLevel:'neet', language, getToken: () => user.getIdToken(), signal:controller.signal })) {
          if (!active) return;
          if (event.type === 'delta') { answer += event.text; setResult({ text: answer, status: 'loading', key }); }
        }
        if (!active) return;
        if (!answer.trim()) throw new Error('No notes returned');
        if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
        cache.set(key, answer);
        setResult({ text: answer, status: 'done', key });
      } catch (e) {
        if (active && e.name !== 'AbortError') setResult({ text: '', status: 'error', key });
      }
    }, 350);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [key, uid, localNotes, title, grade, chapter?.title, language, user, retry]);
  const current = result.key === key ? result : { text: '', status: 'loading' };
  return <div className="ap-stack hub-topic-study">
    <section className="ap-card ap-panel">
      <div className="ap-row ap-row--wrap"><span className="ap-chip">NEET Biology {grade ? '· Class ' + grade : ''}</span><span className="ap-muted">Read • Revise • Practice</span></div>
      <h2>Understand {title}</h2>
      <label>Notes language <select className="ap-input" value={language} onChange={e=>setLanguage(e.target.value)}><option value="english">English</option><option value="hinglish">Hinglish</option><option value="hindi">Hindi</option></select></label>
      {special && <TopicIllustration visual="mitochondria" title="Mitochondrion"/>}
      {localNotes ? <MarkdownContent text={MITOCHONDRIA_NOTES}/> : user ? <>
        <p className="ap-muted">AI-generated revision notes. Verify exam-critical facts with NCERT.</p>
        {current.text && <MarkdownContent text={current.text}/>}
        {current.status === 'loading' && <p role="status">Preparing your topic notes and concept diagram…</p>}
        {current.status === 'error' && <div role="alert"><p>Topic notes could not load right now. Your textbook and reading links are still available.</p><button className="ap-btn ap-btn--primary" onClick={()=>setRetry(n=>n+1)}>Try again</button></div>}
      </> : <p> <Link to="/login">Log in</Link> to open AI-generated topic notes and concept diagrams. Use the textbook links below without generating notes.</p>}
    </section>
    <section className="ap-card ap-panel">
      <h2>Read the same topic</h2>
      <p>NCERT first, then additional illustrated reading and optional books.</p>
      <div className="ap-row ap-row--wrap">
        <a className="ap-btn ap-btn--primary" href={reading?.textbook || 'https://ncert.nic.in/textbook.php'} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{reading ? 'Find NCERT chapter and topic' : 'Open NCERT textbooks'}</a>
        {reading && <a className="ap-btn ap-btn--ghost" href={reading.exemplar} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{reading.exactExtra ? 'NCERT Exemplar: Chapter 8, page 2' : 'Find NCERT Exemplar for this topic'}</a>}
        {reading && <a className="ap-btn ap-btn--ghost" href={reading.extra} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{reading.exactExtra ? 'Read mitochondria in OpenStax' : 'Find illustrated reading for this topic'}</a>}
      </div>
      {reading && <details open><summary><strong>Additional books for {title}</strong></summary><p className="ap-muted">Search the book for this topic. Previews vary by publisher; paid book pages are not copied into Arya Pathshala.</p>
        <ul className="hub-res">{reading.books.map(b=><li key={b.url}><strong>{b.label}</strong><div className="ap-row ap-row--wrap"><a href={b.topicUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Find {title} in this book</a><a href={b.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Official publisher</a></div></li>)}</ul>
      </details>}
    </section>
    <Link className="ap-btn ap-btn--accent" to={'/tutor?topic='+encodeURIComponent(title)+'&subject=Biology&level=NEET'}>Ask AI Tutor about {title}</Link>
  </div>;
}
