import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CalendarDays, Clock, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { COURSES } from '../../data/courses';
import { isVisibleNEETTrack, batchTrackKey } from '../../cms/catalogTracks';
import { getCategory } from '../../data/categories';
import { byOrder } from '../../cms/model';
import { batchCatalogType, matchesBatchCatalog } from '../../cms/batchCatalog';
import { canUseLocalPreview } from '../../cms/localPreview';
import { db } from '../Login/firebase';
import useAuthUser from '../Login/useAuthUser';
import { loadPublishedBatchCatalog } from '../../cms/store';
import CategorySwitcher from './CategorySwitcher';
import { SCHOOL_SERIES, SCHOOL_SOURCE, schoolBatch } from '../../cms/schoolCurriculum';
import { DemoNote, EmptyState } from './shared';

const demoBatches = COURSES.map((course, order) => ({
  id: `preview-${course.id}`, classId: course.categoryId, name: course.title,
  description: course.description, duration: course.duration, coverUrl: course.coverUrl, subjectIds: course.subjects.map(s => s.slug),
  status: 'published', catalogType: course.access || ['free', 'paid', 'both'][order % 3], order: course.id === 'neet-rank-booster' ? COURSES.length : course.id === 'neet-pyq-series' ? COURSES.findIndex(c => c.id === 'neet-rank-booster') : order, demo: true, catalogKey: course.id
}));
const emptyCatalog = { batches: [], courses: [] };
const filters = [{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }];

export default function HomeBatchCatalog({ routeCategories = false, initialClassId = 'neet' }) {
  const user = useAuthUser();
  const demo = canUseLocalPreview(!!db, typeof window !== 'undefined' ? window.location.hostname : '');
  const carouselRef = useRef(null);
  const scrollCards = (direction) => carouselRef.current?.scrollBy({ left: direction * 280, behavior: 'smooth' });
  const [classId, setClassId] = useState(initialClassId);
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
  // Display only public marketing details until real CMS batches are available.
  // Never send preview IDs or sample resources to the production hub.
  const neetCards = demoBatches.filter(b => b.classId === 'neet' && isVisibleNEETTrack(b.catalogKey));
  const liveCards = neetCards.map(card => {
    const published = catalog.batches.find(b => b.classId === 'neet' && b.status === 'published' && batchTrackKey(b) === card.catalogKey);
    return { ...card, id: published?.id || card.catalogKey, ...(published ? { actualBatchId: published.id } : {}), demo: false };
  });
  // School cards use the same reviewed catalogue on both homepage and course pages.
  // Once imported, display the real, editable batch metadata; never fake lectures or enrollments.
  const schoolCards = SCHOOL_SERIES.map((series, order) => {
    const fallback = schoolBatch(series, order);
    const published = catalog.batches.find(b => b.id === fallback.id && b.status === 'published');
    return published ? { ...fallback, ...published, coverUrl: published.coverUrl || fallback.coverUrl } : (!demo && user && status === 'ready' ? null : fallback);
  }).filter(Boolean);
  const schoolIds = new Set(schoolCards.map(b => b.id));
  const source = demo ? [...demoBatches, ...schoolCards] : [...liveCards, ...schoolCards, ...catalog.batches.filter(b => b.classId !== 'neet' && !b.demo && b.importSource !== SCHOOL_SOURCE && !schoolIds.has(b.id))];
  const batches = source.filter(b => isVisibleNEETTrack(b.catalogKey) && (b.catalogType === 'pending' ? b.classId === classId && selectedTypes.length === 2 : selectedTypes.some(type => matchesBatchCatalog(b, classId, type, catalog.courses)))).sort(byOrder);
  return (
    <section id="home-batches" className="ap-container ap-home-category-section" aria-labelledby="cats">
      <h2 id="cats" className="ap-sr-only">Choose your class or exam</h2>
      <CategorySwitcher activeId={classId} onSelect={routeCategories ? undefined : (id) => { setClassId(id); if (carouselRef.current) carouselRef.current.scrollLeft = 0; }} />
      <div className="ap-home-batch-heading">
        <h2>{getCategory(classId).title} batches</h2>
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
      {!demo && status === 'loading' && !['neet', 'class-9', 'class-10'].includes(classId) ? <p role="status">Loading batches...</p>
        : !demo && status === 'error' && !['neet', 'class-9', 'class-10'].includes(classId) ? <EmptyState title="Batches could not load">Please try again shortly.</EmptyState>
        : !batches.length ? <EmptyState title="No matching batches yet">Published batches will appear here once your teachers add them.</EmptyState>
        : <div className="ap-home-batches" ref={carouselRef} aria-live="polite">
          {batches.map(b => {
            const type = batchCatalogType(b, catalog.courses);
            const label = b.catalogType === 'pending' ? 'Access to be announced' : type === 'both' ? 'Free & Paid' : type === 'paid' ? 'Paid' : 'Free';
            return <article key={b.id} className="ap-card ap-home-batch-card">
              {b.coverUrl ? <img className="ap-home-batch-cover" src={b.coverUrl} alt="" loading="lazy" /> : <div className="ap-home-batch-cover ap-home-batch-placeholder"><BookOpen size={36} aria-hidden="true" /><span>{getCategory(classId).title}</span></div>}
              <div className="ap-home-batch-body">
                <div className="ap-row ap-row--wrap"><span className="ap-badge">{label}</span>{demo && <span className="ap-badge ap-badge--demo">Demo</span>}</div>
                <h3>{b.name}</h3>
                {b.description && <p className="ap-muted">{b.description}</p>}
                <div className="ap-home-batch-meta">{b.session && <span><CalendarDays size={16} aria-hidden="true" />{b.session}</span>}{b.duration && <span><Clock size={16} aria-hidden="true" />{b.duration}</span>}</div>
                <Link className="ap-btn ap-btn--primary ap-btn--sm" to={b.importSource === SCHOOL_SOURCE && b.subjectIds?.length === 1 ? `/hub/${classId}/${b.id}/${b.subjectIds[0]}` : demo || classId !== 'neet' || b.actualBatchId ? `/hub/${classId}/${b.id}` : `/hub/neet?track=${encodeURIComponent(b.catalogKey)}`}>View details<span className="ap-sr-only">: {b.name}</span></Link>
              </div>
            </article>;
          })}
        </div>}
    </section>
  );
}
