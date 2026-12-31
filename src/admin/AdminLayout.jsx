import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, Layers, GraduationCap, ScanEye, Users, ClipboardList, BookOpen, ListTree, ListOrdered, PlayCircle, FileText, HelpCircle, Share2, Menu, X, Home, ShieldAlert, ShieldCheck, ExternalLink } from 'lucide-react';
import { useAdminStatus, useContent } from '../cms/hooks';
import { firebaseConfigError } from '../components/Login/firebase';
import { BrandMark } from '../components/Header/Header';
import { AdminContext } from './AdminContext';
import { Notice } from './ui';
import ErrorBoundary from '../components/ErrorBoundary';
import '../styles/admin.css';

const ITEMS = [
  { to: '/admin/content', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/content/courses', label: 'Courses', icon: GraduationCap },
  { to: '/admin/content/monitoring', label: 'Free / paid & monitoring', icon: ScanEye },
  { to: '/admin/content/compliance', label: 'Compliance', icon: ShieldCheck },
  { to: '/admin/content/watch-progress', label: 'Lecture watch progress', icon: PlayCircle },
  { to: '/admin/content/attention', label: 'Attention estimates', icon: ScanEye },
  { to: '/admin/content/batches', label: 'Batches', icon: Layers },
  { to: '/admin/content/teachers', label: 'Teachers', icon: Users },
  { to: '/admin/content/subjects', label: 'Manage Subjects', icon: BookOpen },
  { to: '/admin/content/chapters', label: 'Manage Chapters', icon: ListTree },
  { to: '/admin/content/topics', label: 'Manage Topics', icon: ListOrdered },
  { to: '/admin/content/lectures', label: 'Manage Lectures', icon: PlayCircle },
  { to: '/admin/content/resources', label: 'Notes & PDFs', icon: FileText },
  { to: '/admin/content/dpps', label: 'DPP', icon: ClipboardList },
  { to: '/admin/content/questions', label: 'Practice Questions', icon: HelpCircle },
  { to: '/admin/content/socialLinks', label: 'Social Links & Contact', icon: Share2 },
];

function Gate({ title, children, action }) {
  return (
    <div className="ap-scope adm-gate ap-brandbg">
      <div className="ap-card adm-gate__box">
        <ShieldAlert size={40} aria-hidden="true" />
        <h1>{title}</h1>
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}

/** The portal shell. Content only mounts after the signed ID token proves the admin claim. */
export default function AdminLayout() {
  const admin = useAdminStatus();
  if (firebaseConfigError || admin.status === 'unconfigured') {
    return <Gate title="Admin portal is not available" action={<Link className="ap-btn ap-btn--ghost" to="/">Back to home</Link>}>Firebase is not configured for this deployment, so content cannot be loaded or saved.</Gate>;
  }
  if (admin.status === 'loading') return <Gate title="Checking your access…">One moment.</Gate>;
  if (admin.status === 'signedout') {
    return <Gate title="Sign in to continue" action={<Link className="ap-btn ap-btn--primary" to="/admin/login">Admin Login</Link>}>The admin portal is only for Arya Pathshala administrators.</Gate>;
  }
  if (admin.status !== 'admin') {
    return <Gate title="Admins only" action={<Link className="ap-btn ap-btn--ghost" to="/admin/login">Use an admin account</Link>}>This account does not have admin access. Students cannot open or change content.</Gate>;
  }
  return <AdminShell user={admin.user} />;
}

function AdminShell({ user }) {
  const content = useContent({ admin: true });
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);
  // An effect callback must return nothing or a cleanup FUNCTION. This one used to be
  // `useEffect(() => window.scrollTo(0, 0), [pathname])`, which returns the VALUE of the call. In current Chromium
  // `window.scrollTo()` returns a Promise. React keeps whatever an effect returns and calls it as the cleanup the next
  // time the path changes, so the first sidebar click threw "c is not a function" and, with no error boundary, the whole
  // app unmounted (blank page). Block bodies make it impossible to return a value by accident.
  useEffect(() => {
    setDrawer(false);
  }, [pathname]);
  useEffect(() => {
    try {
      window.scrollTo(0, 0);
    } catch (e) {
      // scrolling is cosmetic; it must never break navigation
    }
  }, [pathname]);

  return (
    <AdminContext.Provider value={{ user, content }}>
      <div className="ap-scope ap-learn adm-shell">
        {drawer && <div className="ap-learn__scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
        <aside id="adm-sidebar" className={`ap-side ${drawer ? 'is-open' : ''}`} aria-label="Admin navigation">
          <div className="ap-side__top">
            <Link to="/" className="ap-brand" aria-label="Arya Pathshala home">
              <BrandMark size={44} />
              <span className="ap-side__label ap-side__brand">Arya Pathshala<small>Content admin</small></span>
            </Link>
            <button type="button" className="ap-iconbtn ap-side__close" onClick={() => setDrawer(false)} aria-label="Close menu"><X size={20} /></button>
          </div>
          <nav>
            <ul>
              {ITEMS.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink to={to} end={end} className={({ isActive }) => `ap-side__link ${isActive ? 'is-active' : ''}`}>
                    <Icon size={20} aria-hidden="true" /><span className="ap-side__label">{label}</span>
                  </NavLink>
                </li>
              ))}
              <li>
                <NavLink to="/hub" className="ap-side__link"><Layers size={20} aria-hidden="true" /><span className="ap-side__label">View student site <ExternalLink size={12} aria-hidden="true" /></span></NavLink>
              </li>
            </ul>
          </nav>
        </aside>
        <div className="ap-learn__main ap-brandbg">
          <div className="ap-topbar">
            <button type="button" className="ap-iconbtn ap-topbar__menu" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer} aria-controls="adm-sidebar"><Menu size={22} /></button>
            <Link to="/" className="ap-btn ap-btn--ghost ap-btn--sm"><Home size={16} aria-hidden="true" /> Home</Link>
            <span className="ap-topbar__spacer" />
            <span className="ap-topbar__user">{user.email || 'Admin'}</span>
          </div>
          <main className="ap-learn__content" id="main">
            {content.status === 'loading' && <Notice>Loading content…</Notice>}
            {content.status === 'error' && <Notice kind="error">{content.error} <button type="button" className="ap-btn ap-btn--ghost ap-btn--sm" onClick={content.reload}>Try again</button></Notice>}
            {/* One broken section shows a message here; the sidebar stays usable and changing section resets it. */}
            <ErrorBoundary resetKey={pathname} title="This admin section could not be shown"><Outlet /></ErrorBoundary>
          </main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
