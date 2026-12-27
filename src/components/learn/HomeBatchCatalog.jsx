import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CalendarDays, Clock, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { COURSES } from '../../data/courses';
import { getCategory } from '../../data/categories';
import { byOrder } from '../../cms/model';
import { batchCatalogType, matchesBatchCatalog } from '../../cms/batchCatalog';
import { canUseLocalPreview } from '../../cms/localPreview';
import { db } from '../Login/firebase';
import useAuthUser from '../Login/useAuthUser';
import { loadPublishedBatchCatalog } from '../../cms/store';
import CategorySwitcher from './CategorySwitcher';
import { DemoNote, EmptyState } from './shared';

const demoBatches = COURSES.map((course, order) => ({
  id: `preview-${course.id}`, classId: course.categoryId, name: course.title,
  description: course.description, duration: course.duration, subjectIds: course.subjects.map(s => s.slug),
  status: 'published', catalogType: ['free', 'paid', 'both'][order % 3], order, demo: true, catalogKey: course.id
}));
const emptyCatalog = { batches: [], courses: [] };
const filters = [{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }];

export default function HomeBatchCatalog() {
  const user = useAuthUser();
  const demo = canUseLocalPreview(!!db, typeof window !== 'undefined' ? window.location.hostname : '');
  const carouselRef = useRef(null);
  const scrollCards = (direction) => carouselRef.current?.scrollBy({ left: direction * 280, behavior: 'smooth' });
  const [classId, setClassId] = useState('neet');
  const [neetGrade, setNeetGrade] = useState('11');
  const [selectedTypes, setSelectedTypes] = useState(['free', 'paid']);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftTypes, setDraftTypes] = useState(['free', 'paid']);
  const toggleDraft = value => setDraftTypes(previous => previous.includes(value) ? previous.filter(v => v !== value) : [...previous, value]);
  const applyTypes = () => { setSelectedTypes(draftTypes.length ? draftTypes : ['free', 'paid']); setFilterOpen(false); if (carouselRef.current) carouselRef.current.scrollLeft = 0; };
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [status, setStatus] = useState('idle');
  useEffect(() => {
    if (!db || !user) { setCatalog(emptyCatalog); setStatus('idle'); return undefined; }
    let live = true;
    setStatus('loading');
    setCatalog(emptyCatalog);
    loadPublishedBatchCatalog().then((value) => {
      if (live) { setCatalog(value); setStatus('ready'); }
    }).catch(() => { if (live) setStatus('error'); });
    return () => { live = false; };
  }, [user]);
  const batches = (demo ? demoBatches : catalog.batches).filter(b => selectedTypes.some(type => matchesBatchCatalog(b, classId, type, catalog.courses)) && (classId !== 'neet' || !b.catalogGrade || b.catalogGrade === 'both' || String(b.catalogGrade) === neetGrade)).sort(byOrder);
  return (
    <section id="home-batches" className="ap-container ap-home-category-section" aria-labelledby="cats">
      <h2 id="cats" className="ap-sr-only">Choose your class or exam</h2>
      <CategorySwitcher activeId={classId} onSelect={(id) => { setClassId(id); if (carouselRef.current) carouselRef.current.scrollLeft = 0; }} />
      {classId === 'neet' && <nav className="ap-neet-grade-selector" aria-label="NEET class">
        {['11', '12'].map(grade => <button key={grade} type="button" className="ap-chip" aria-pressed={neetGrade === grade} onClick={() => { setNeetGrade(grade); if (carouselRef.current) carouselRef.current.scrollLeft = 0; }}>Class {grade}</button>)}
      </nav>}
      <div className="ap-home-batch-heading">
        <h2>{classId === 'neet' ? `NEET · Class ${neetGrade}` : getCategory(classId).title} batches</h2>
        <div className="ap-batch-type-filter" onKeyDown={event => { if (event.key === 'Escape') setFilterOpen(false); }}>
          <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" aria-expanded={filterOpen} aria-controls="batch-type-options" onClick={() => { setDraftTypes(selectedTypes); setFilterOpen(value => !value); }}>
            Batch Type: {selectedTypes.length === 2 ? 'Free & Paid' : selectedTypes[0] === 'paid' ? 'Paid' : 'Free'} <ChevronDown size={16} aria-hidden="true" />
          </button>
          {filterOpen && <div className="ap-batch-type-popover" id="batch-type-options" role="group" aria-label="Choose batch type">
            {filters.map(item => <label key={item.value}><input type="checkbox" checked={draftTypes.includes(item.value)} onChange={() => toggleDraft(item.value)} />{item.label}</label>)}
            <div className="ap-row ap-row--wrap"><button className="ap-btn ap-btn--ghost ap-btn--sm" type="button" onClick={() => setDraftTypes(['free', 'paid'])}>Reset</button><button className="ap-btn ap-btn--primary ap-btn--sm" type="button" onClick={applyTypes} disabled={!draftTypes.length}>Apply</button></div>
          </div>}
        </div>
      </div>
      {batches.length > 1 && <div className="ap-home-batch-arrows" aria-label="Scroll batches"><button type="button" className="ap-iconbtn" aria-label="Previous batches" onClick={() => scrollCards(-1)}><ChevronLeft size={20} aria-hidden="true" /></button><button type="button" className="ap-iconbtn" aria-label="Next batches" onClick={() => scrollCards(1)}><ChevronRight size={20} aria-hidden="true" /></button></div>}
      {demo && <DemoNote>Local demo batches for testing layout and Free/Paid filters only. Real published batches and prices are not configured here.</DemoNote>}
      {!demo && !user ? <EmptyState title="Sign in to see published batches" action={<Link className="ap-btn ap-btn--primary" to="/login">Log in</Link>}>Sign in to view the current Arya Pathshala batch catalogue.</EmptyState>
        : !demo && status === 'loading' ? <p role="status">Loading batches...</p>
        : !demo && status === 'error' ? <EmptyState title="Batches could not load">Please try again shortly.</EmptyState>
        : !batches.length ? <EmptyState title="No matching batches yet">Published batches will appear here once your teachers add them.</EmptyState>
        : <div className="ap-home-batches" ref={carouselRef} aria-live="polite">
          {batches.map(b => {
            const type = batchCatalogType(b, catalog.courses);
            const label = type === 'both' ? 'Free & Paid' : type === 'paid' ? 'Paid' : 'Free';
            return <article key={b.id} className="ap-card ap-home-batch-card">
              {b.coverUrl ? <img className="ap-home-batch-cover" src={b.coverUrl} alt="" loading="lazy" /> : <div className="ap-home-batch-cover ap-home-batch-placeholder"><BookOpen size={36} aria-hidden="true" /><span>{classId === 'neet' ? `NEET · Class ${neetGrade}` : getCategory(classId).title}</span></div>}
              <div className="ap-home-batch-body">
                <div className="ap-row ap-row--wrap"><span className="ap-badge">{label}</span>{demo && <span className="ap-badge ap-badge--demo">Demo</span>}</div>
                <h3>{b.name}</h3>
                {b.description && <p className="ap-muted">{b.description}</p>}
                <div className="ap-home-batch-meta">{b.session && <span><CalendarDays size={16} aria-hidden="true" />{b.session}</span>}{b.duration && <span><Clock size={16} aria-hidden="true" />{b.duration}</span>}</div>
                <Link className="ap-btn ap-btn--primary ap-btn--sm" to={`/hub/${classId}/${b.id}${classId === 'neet' ? `?grade=${neetGrade}` : ''}`}>View details<span className="ap-sr-only">: {b.name}</span></Link>
              </div>
            </article>;
          })}
        </div>}
    </section>
  );
}
