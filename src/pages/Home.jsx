import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { TEACHERS } from '../data/teachers';
import { TeacherCard } from '../components/learn/shared';
import { ClassroomBackground } from '../components/learn/BrandBackground';
import SiteFooter from '../components/learn/SiteFooter';
import HomeBatchCatalog from '../components/learn/HomeBatchCatalog';



export default function Home() {
  const teachersRef = useRef(null);
  const swipeTeachers = direction => teachersRef.current?.scrollBy({ left: direction * 265, behavior: 'smooth' });
  return (
    <ClassroomBackground className="ap-scope ap-home">
      <section className="ap-hero">
        <div className="ap-container ap-hero__grid">
          <div className="ap-hero__text">
            <span className="ap-hero__eyebrow">Arya Pathshala</span><h1>Your Dreams, Your Guidance</h1>
            <p>
              Arya Pathshala is an online learning platform for Class 9, Class 10 and NEET students. Watch chapter-wise lectures, practise with
              DPPs, and clear your doubts with an AI Tutor that explains in the language you are comfortable with.
            </p>
            <div className="ap-row ap-row--wrap">
              <a href="#home-batches" className="ap-btn ap-btn--accent">
                Explore Courses <ArrowRight size={18} aria-hidden="true" />
              </a>
              <Link to="/tutor" className="ap-btn ap-btn--ghost">Try the AI Tutor</Link>
            </div>
          </div>
          <figure className="ap-hero__photo">
            <img
              src="/assets/arya-home-hero-image.jpg"
              srcSet="/assets/arya-home-hero-image-760.jpg 760w, /assets/arya-home-hero-image.jpg 1400w"
              sizes="(min-width: 540px) 46vw, 92vw"
              width="1400"
              height="788"
              alt="Smiling Arya Pathshala students in blue polo shirts giving a thumbs up in front of the Arya Pathshala board"
              fetchPriority="high"
              decoding="async"
            />
          </figure>
        </div>
      </section>

      <HomeBatchCatalog />






      <section className="ap-container ap-section">
        <div className="ap-cta">
          <div>
            <h2>Stuck on a doubt?</h2>
            <p>Ask the AI Tutor. It explains step by step in Hindi, English or Hinglish, and says so when it is not sure.</p>
          </div>
          <Link to="/tutor" className="ap-btn ap-btn--accent">Open the AI Tutor</Link>
        </div>
      </section>
      <section className="ap-container ap-section ap-home-teacher-section" aria-labelledby="tch">
        <div className="ap-home-batch-heading">
          <div><h2 id="tch">Meet your teachers</h2><p className="ap-muted">Three teachers take every subject across the courses.</p></div>
          <div className="ap-home-batch-arrows" aria-label="Scroll teachers">
            <button type="button" className="ap-iconbtn" aria-label="Previous teachers" onClick={() => swipeTeachers(-1)}><ChevronLeft size={20} aria-hidden="true" /></button>
            <button type="button" className="ap-iconbtn" aria-label="Next teachers" onClick={() => swipeTeachers(1)}><ChevronRight size={20} aria-hidden="true" /></button>
          </div>
        </div>
        <div className="ap-home-teachers" ref={teachersRef}>
          {TEACHERS.map((t) => <TeacherCard key={t.id} teacher={t} />)}
        </div>
      </section>
      <SiteFooter />
    </ClassroomBackground>
  );
}
