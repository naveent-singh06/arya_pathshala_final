import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Layers, Sparkles, CheckCircle2, Clock } from 'lucide-react';
import { useLearn } from '../components/learn/LearnContext';

import { MyBatches } from './hub/MyLearning';
import useHubData from './hub/useHubData';
import LectureWatchProgress from './hub/LectureWatchProgress';
import { formatDuration } from '../engagement/progressClient';
import LocalProfileEditor from '../components/learn/LocalProfileEditor';
import { LogoWatermark } from '../components/learn/BrandBackground';
import { DemoNote, EmptyState } from '../components/learn/shared';
import { buildTree, batchSubjects, batchProgress } from '../cms/model';
import '../styles/hub.css';

export default function Dashboard() {
  const { user } = useLearn();
  const hub = useHubData();
  const name = (user && (user.displayName || user.email)) || hub.value.profile?.name || 'Student';
  const { data, enrolled, progress, localPreview } = hub.value;
  const [failedPhoto, setFailedPhoto] = useState(null);
  const photo = user && /^https:\/\//i.test(user.photoURL || '') ? user.photoURL : localPreview ? hub.value.profile?.photo || null : null;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || 'S';
  const joined = data.batches.filter((batch) => enrolled.includes(batch.id));
  const ids = new Set(joined.flatMap((batch) => batchSubjects(data, batch).map((s) => s.id)));
  const tree = buildTree(data).filter((subject) => ids.has(subject.id));
  const total = batchProgress(tree, progress);
  const topics = tree.flatMap((subject) => subject.chapters.flatMap((chapter) => chapter.topics));
  const bookmarked = topics.filter((topic) => progress[topic.id]?.bookmarked);
  return (
    <div className="ap-stack" style={{ gap: 22 }}>
      <LogoWatermark as="section" className="ap-card ap-welcome">
        <div className="ap-row" aria-label="My student profile" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
          <div aria-label="Profile photo" style={{ width: 68, height: 68, display: 'grid', placeItems: 'center', overflow: 'hidden', borderRadius: '50%', background: 'var(--ap-border, #ddd)', fontSize: 24, fontWeight: 700 }}>
            {photo && photo !== failedPhoto ? <img src={photo} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setFailedPhoto(photo)} /> : initials}
          </div>
          <div><h1>Welcome Back, {name}!</h1><p className="ap-muted">{localPreview ? 'Student profile · local preview, not an account' : 'My student profile'}</p></div>
        </div>
        <p className="ap-tagline">Dreams Find Wings Here</p>
        <p>Pick up where you left off, explore your batches and learn at your own pace.</p>
      </LogoWatermark>
      {localPreview && <LocalProfileEditor profile={hub.value.profile || {}} save={hub.value.savePreviewProfile} />}
      {localPreview && <DemoNote>Local preview only. Progress is stored in this browser, not in a student account.</DemoNote>}
      {hub.status === 'ready' && <>
        <section className="ap-stats" aria-label="Your learning overview">
          <div className="ap-card ap-stat"><Layers size={22} aria-hidden="true" /><strong>{joined.length}</strong><span>My batches</span></div>
          <div className="ap-card ap-stat"><CheckCircle2 size={22} aria-hidden="true" /><strong>{total.done}/{total.total}</strong><span>Topics completed</span></div>
          <div className="ap-card ap-stat"><BookOpen size={22} aria-hidden="true" /><strong>{total.percent}%</strong><span>Topic progress</span></div>
          <div className="ap-card ap-stat"><Clock size={22} aria-hidden="true" /><strong>{bookmarked.length}</strong><span>Saved topics</span></div>
        </section>
        <section className="ap-stack" aria-label="My courses and batches">
          <h2>My batches &amp; learning</h2>
          <MyBatches hub={hub.value} />
        </section>
        {bookmarked.length > 0 && <section className="ap-card ap-panel"><h2>Saved topics</h2><ul className="ap-bullets">{bookmarked.map((topic) => <li key={topic.id}><Link to={`/hub/topic/${topic.id}`}>{topic.title}</Link></li>)}</ul></section>}
      </>}
      {hub.status === 'loading' && <p role="status">Loading your batches.</p>}
      {hub.status === 'unconfigured' && <EmptyState title="The learning database is not connected">Your real courses and progress will appear when Firebase is configured.</EmptyState>}
      {hub.status === 'error' && <EmptyState title="Could not load your courses" action={<button className="ap-btn ap-btn--primary" onClick={hub.reload}>Try again</button>}>{hub.error}</EmptyState>}
      {localPreview ? <section className="ap-card ap-panel" aria-label="Local lecture watch progress">
        <h2>My lectures</h2>
        <p><strong>{Object.values(hub.value.lectureProgress || {}).filter(i => i.watchedSeconds > 0).length}</strong> lectures watched · {formatDuration(Object.values(hub.value.lectureProgress || {}).reduce((n,i) => n+i.watchedSeconds,0))} unique video time</p>
        {Object.values(hub.value.lectureProgress || {}).map(i => <div key={i.lectureId} className="ap-row ap-row--wrap"><Link to={`/hub/topic/${i.topicId}?tab=lecture`}>{i.lectureTitle}</Link><span>{i.percent}% watched</span></div>)}
        <p className="ap-muted">Local browser progress only; not a student account or camera report.</p>
      </section> : <LectureWatchProgress />}
      <section className="ap-card ap-panel" aria-label="My learning reports">
        <h2>My learning reports</h2>
        <div className="ap-row ap-row--wrap">
          <Link className="ap-btn ap-btn--primary" to="/progress">My progress</Link>
          {user && <Link className="ap-btn ap-btn--ghost" to="/attention-reports">My lecture attention estimates</Link>}
          {localPreview && <Link className="ap-btn ap-btn--ghost" to="/hub/topic/preview-neet-topic-wise-biology-chapter-2-cell-topic-3?batch=preview-neet-topic-wise&grade=11&tab=lecture">View Face Tracker demo</Link>}
        </div>
        {!user && <p className="ap-muted">Log in to see your account's saved lecture reports.</p>}
      </section>
      <section className="ap-card ap-panel"><h2>Study tools</h2>
        <p className="ap-muted">Your lecture, notes, DPP, PYQ and practice are organized inside each topic. Open a batch to access your real published resources.</p>
        <div className="ap-quicklinks">
          <Link className="ap-card ap-quicklink" to="/batches"><Layers size={22} aria-hidden="true" /> Explore batches</Link>
          <Link className="ap-card ap-quicklink" to="/hub"><BookOpen size={22} aria-hidden="true" /> All learning</Link>
          <Link className="ap-card ap-quicklink" to="/tutor"><Sparkles size={22} aria-hidden="true" /> AI Tutor</Link>
        </div>
      </section>
      <section className="ap-card ap-panel" aria-label="Additional student tools">
        <h2>Additional student tools</h2>
        <p className="ap-muted">These existing tools are separate from course and topic progress.</p>
        <div className="ap-row ap-row--wrap">
          <Link className="ap-btn ap-btn--ghost ap-btn--sm" to="/personalattendance">Personal attendance</Link>
          <Link className="ap-btn ap-btn--ghost ap-btn--sm" to="/planner">Planner</Link>
          <Link className="ap-btn ap-btn--ghost ap-btn--sm" to="/schedule">Schedule</Link>
        </div>
      </section>
    </div>
  );
}
