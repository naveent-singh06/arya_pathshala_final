import React from 'react';
import { Link } from 'react-router-dom';
import { FileText, ClipboardList, Sparkles, ListChecks, ScanFace, CalendarDays, NotebookPen, UserCheck } from 'lucide-react';
import { useLearn } from '../components/learn/LearnContext';
import { COURSES, getCourse, courseLectures, coursePath } from '../data/courses';
import { TEACHERS, getTeacher } from '../data/teachers';
import { TESTS } from '../data/practice';
import { featuredCourse } from '../data/continueLearning';
import { courseProgress } from '../data/learnerState';
import { cameraFeatureEnabled } from '../engagement/faceTracker/cameraAdapter';
import DashboardLearning from './hub/DashboardLearning';
import LectureWatchProgress from './hub/LectureWatchProgress';
import ContinueCard from '../components/learn/ContinueCard';
import RecentActivity from '../components/learn/RecentActivity';
import { LogoWatermark } from '../components/learn/BrandBackground';
import { CATEGORIES } from '../data/categories';
import { accentStyle, Avatar, ProgressBar, DemoNote, EmptyState } from '../components/learn/shared';
import { SHOW_LEGACY_TOOLS } from '../legacyTools';
import { useUser } from '../UserContext';

const QUICK = [
  { to: '/study-material', label: 'Notes & PDFs', icon: FileText },
  { to: '/practice', label: 'DPP / Practice', icon: ClipboardList },
  { to: '/tests', label: 'Tests & Quizzes', icon: ListChecks },
  { to: '/tutor', label: 'AI Tutor', icon: Sparkles },
];

// Face recognition is an admin-only legacy tool. It is hidden here unless the legacy tools are switched on
// AND the signed-in account is a verified admin. (The route itself is protected either way.)
const FACE_TOOL = { to: '/facerecog', label: 'Face recognition', icon: ScanFace };
const TOOLS = [
  { to: '/personalattendance', label: 'Personal attendance', icon: UserCheck },
  { to: '/planner', label: 'Planner', icon: NotebookPen },
  { to: '/schedule', label: 'Schedule', icon: CalendarDays },
];

export default function Dashboard() {
  const { user, state } = useLearn();
  const { isAdmin } = useUser() || {}; // from the signed admin claim, set in App.js
  const name = (user && (user.displayName || user.email)) || 'Student';
  const enrolled = state.enrolled.map(getCourse).filter(Boolean);
  const featured = featuredCourse(state);
  const myTeacherIds = [...new Set(enrolled.flatMap((c) => c.subjects.map((s) => s.teacherId)))];
  const myTeachers = (myTeacherIds.length ? myTeacherIds : TEACHERS.map((t) => t.id)).map(getTeacher).filter(Boolean);
  const allLectures = enrolled.flatMap((c) => courseLectures(c));
  const overall = courseProgress(state, allLectures.map((l) => l.id));
  const pending = TESTS.filter((t) => !state.results[t.id]);
  const upcoming = pending;

  return (
    <div className="ap-stack" style={{ gap: 22 }}>
      <LogoWatermark as="section" className="ap-card ap-welcome">
        <h1>Welcome Back, {name}!</h1>
        <p className="ap-tagline">Your Dreams, Our Guidance.</p>
        <p>{enrolled.length ? 'Small steps every day add up. Pick up where you left off.' : 'Every great result starts with one lecture. Enroll in a course to begin.'}</p>
      </LogoWatermark>
      <DemoNote>Courses, lectures and quizzes here are sample content. Your progress is saved in this browser only, not on a server.</DemoNote>

      <div className="ap-stats">
        <div className="ap-card ap-stat"><strong>{enrolled.length}</strong><span>My courses</span></div>
        <div className="ap-card ap-stat"><strong>{overall.percent}%</strong><span>Learning progress</span></div>
        <div className="ap-card ap-stat"><strong>{overall.done}</strong><span>Completed lectures</span></div>
        <div className="ap-card ap-stat"><strong>{upcoming.length}</strong><span>Upcoming tests (quizzes to take)</span></div>
      </div>

      <DashboardLearning />

      <LectureWatchProgress />

      {cameraFeatureEnabled() && (
        <p><Link to="/attention-reports">My lecture attention estimates</Link> <span className="ap-muted">(camera-tracked lectures only; approximate estimates, not grades, rankings or attendance, and looking at the screen does not prove learning)</span></p>
      )}

      {featured ? (
        <ContinueCard course={featured} state={state} />
      ) : (
        <EmptyState title="No course started yet" action={<Link className="ap-btn ap-btn--primary" to="/courses">Browse courses</Link>}>
          Choose a course for Class 9, Class 10 or NEET and enroll for free.
        </EmptyState>
      )}

      <section aria-labelledby="dash-explore">
        <h2 id="dash-explore" style={{ fontSize: '1.3rem', marginBottom: 12 }}>Explore courses</h2>
        <div className="ap-explore">
          {CATEGORIES.map((c) => (
            <Link key={c.id} to={`/courses/${c.id}`} className="ap-card" style={accentStyle(c.accent)}>
              <strong>{c.title}</strong>
              <span>{c.audience}</span>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="dash-resources">
        <h2 id="dash-resources" style={{ fontSize: '1.3rem', marginBottom: 12 }}>Study resources</h2>
        <div className="ap-quicklinks">
          {QUICK.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} className="ap-card ap-quicklink"><Icon size={24} aria-hidden="true" />{label}</Link>
          ))}
        </div>
      </section>

      <div className="ap-two">
        <section className="ap-card ap-panel" aria-labelledby="dash-courses">
          <h2 id="dash-courses">Enrolled courses</h2>
          {enrolled.length ? (
            <ul className="ap-stack">
              {enrolled.map((c) => {
                const p = courseProgress(state, courseLectures(c).map((l) => l.id));
                return (
                  <li key={c.id} className="ap-stack" style={{ gap: 6 }}>
                    <Link to={coursePath(c.id)}><strong>{c.title}</strong></Link>
                    <ProgressBar percent={p.percent} label={`${c.title} progress`} />
                    <span className="ap-muted">{p.done} of {p.total} lectures</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ap-muted">You have not enrolled in any course. <Link to="/courses">Browse courses</Link> ({COURSES.length} sample courses).</p>
          )}
        </section>

        <section className="ap-card ap-panel" aria-labelledby="dash-teachers">
          <h2 id="dash-teachers">My teachers</h2>
          <ul className="ap-stack">
            {myTeachers.map((t) => (
              <li key={t.id} className="ap-row">
                <Avatar teacher={t} size={44} />
                <div>
                  <Link to={`/teachers/${t.id}`}><strong>{t.name}</strong></Link>
                  <div className="ap-muted">{t.subject}</div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="ap-card ap-panel" aria-labelledby="dash-activity">
          <h2 id="dash-activity">Recent activity</h2>
          <RecentActivity items={state.activity} limit={6} />
        </section>

        <section className="ap-card ap-panel" aria-labelledby="dash-tests">
          <h2 id="dash-tests">Upcoming tests</h2>
          <p className="ap-muted">Scheduled tests are not available yet. These quizzes are ready to take now.</p>
          {upcoming.length ? (
            <ul className="ap-stack">
              {upcoming.slice(0, 3).map((t) => (
                <li key={t.id} className="ap-row ap-row--wrap" style={{ justifyContent: 'space-between' }}>
                  <span>{t.title}</span>
                  <Link className="ap-btn ap-btn--ghost ap-btn--sm" to={`/tests/${t.id}`}>Start<span className="ap-sr-only">: {t.title}</span></Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>You have attempted every quiz. <Link to="/progress">See your results</Link>.</p>
          )}
        </section>
      </div>

      <section className="ap-card ap-panel" aria-labelledby="dash-tools">
        <h2 id="dash-tools">More tools</h2>
        <div className="ap-quicklinks">
          {(SHOW_LEGACY_TOOLS && isAdmin ? [FACE_TOOL, ...TOOLS] : TOOLS).map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to} className="ap-card ap-quicklink"><Icon size={22} aria-hidden="true" />{label}</Link>
          ))}
        </div>
      </section>
    </div>
  );
}
