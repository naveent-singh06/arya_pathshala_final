import React, { useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { getCategory } from '../data/categories';
import { coursesInCategory } from '../data/courses';
import { CourseCard, EmptyState, DemoNote } from '../components/learn/shared';
import { ClassroomBackground } from '../components/learn/BrandBackground';
import SiteFooter from '../components/learn/SiteFooter';
import CategorySwitcher from '../components/learn/CategorySwitcher';
import HomeBatchCatalog from '../components/learn/HomeBatchCatalog';
import NotFound from './NotFound';

export default function CourseListing() {
  const { categoryId } = useParams();
  const category = getCategory(categoryId || 'neet');
  const [query, setQuery] = useState('');

  const pool = useMemo(() => category ? coursesInCategory(category.id) : [], [category]);

  // Changing category resets the filters, so a stale subject never hides every course.
  React.useEffect(() => {
    setQuery('');
  }, [categoryId]);

  if (!categoryId) return <Navigate to="/courses/neet" replace />;
  if (!category) return <NotFound what="class or exam" />;

  if (['neet', 'class-9', 'class-10'].includes(category.id)) return (
    <ClassroomBackground className="ap-scope ap-listing">
      <HomeBatchCatalog key={category.id} routeCategories initialClassId={category.id} />
      <SiteFooter />
    </ClassroomBackground>
  );
  const needle = query.trim().toLowerCase();
  const shown = pool.filter(
    (c) =>
(!needle || `${c.title} ${c.subjects.map((s) => s.name).join(' ')}`.toLowerCase().includes(needle))
  );

  return (
    <ClassroomBackground className="ap-scope ap-listing">
      <div className="ap-container ap-section">
        <CategorySwitcher activeId={category.id} />
        <header className="ap-pagehead">
          <div>
            <h1>{category ? `${category.title} courses` : 'All courses'}</h1>
            <p>{category ? category.description : 'Every course at Arya Pathshala, for Class 9, Class 10 and NEET.'}</p>
          </div>
          {(!category || category.id !== 'neet') && <Link className="ap-btn ap-btn--primary" to={category ? `/hub/${category.id}` : '/hub'}>Browse published batches</Link>}
        </header>

        <div className="ap-filters">


          <label className="ap-search">
            <Search size={18} aria-hidden="true" />
            <span className="ap-sr-only">Search courses</span>
            <input className="ap-input" type="search" placeholder="Search courses" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        </div>

        <DemoNote>These are sample courses that show how real courses will look. No lecture videos have been uploaded yet.</DemoNote>
        <p className="ap-muted ap-count" role="status">{shown.length} {shown.length === 1 ? 'course' : 'courses'} found</p>

        {shown.length ? (
          <div className="ap-grid-3">{shown.map((c) => <CourseCard key={c.id} course={c} />)}</div>
        ) : (
          <EmptyState
            title="No courses match"
            action={<button type="button" className="ap-btn ap-btn--primary ap-btn--sm" onClick={() => setQuery('')}>Clear filters</button>}
          >
            Try another subject or a shorter search word.
          </EmptyState>
        )}
      </div>
      <SiteFooter />
    </ClassroomBackground>
  );
}
