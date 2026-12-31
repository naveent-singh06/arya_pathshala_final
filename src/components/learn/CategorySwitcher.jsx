import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, GraduationCap, Stethoscope } from 'lucide-react';
import { CATEGORIES } from '../../data/categories';
import { accentStyle } from './shared';

const CATEGORY_ICONS = { 'class-9': BookOpen, 'class-10': GraduationCap, neet: Stethoscope };

export default function CategorySwitcher({ activeId, onSelect }) {
  return (
    <nav className="ap-category-switcher" aria-label="Class or exam">
      {CATEGORIES.map((c) => {
        const Icon = CATEGORY_ICONS[c.id];
        const children = <><span className={`ap-category-tile__icon${c.id === 'neet' ? ' ap-category-tile__icon--neet' : ''}`}><Icon size={c.id === 'neet' ? 34 : 24} aria-hidden="true" /></span><span>{c.title}</span></>;
        return onSelect ? (
          <button key={c.id} type="button" className="ap-category-tile" style={accentStyle(c.accent)} aria-pressed={activeId === c.id} onClick={() => onSelect(c.id)}>{children}</button>
        ) : (
          <Link key={c.id} to={`/courses/${c.id}`} className="ap-category-tile" style={accentStyle(c.accent)} aria-current={activeId === c.id ? 'page' : undefined}>{children}</Link>
        );
      })}
    </nav>
  );
}
