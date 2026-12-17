import React from 'react';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';

// Regression tests for the Admin Portal "blank white screen on the first sidebar click" crash
// (production: "Uncaught TypeError: c is not a function" inside React's effect-cleanup code).
//
// Cause: `useEffect(() => window.scrollTo(0, 0), [pathname])` in AdminLayout returned the VALUE of the call, and current
// Chromium's window.scrollTo() returns a Promise. React keeps whatever an effect returns and calls it as the cleanup when
// the path changes; anything other than `undefined` or a function there throws, and with no error boundary the whole app
// unmounts. (jsdom's scrollTo returns undefined, which is why the old tests never saw it.) These tests make `scrollTo`
// return a Promise, as Chromium does, and also exercise any effect that returns a non-function.

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/Login/firebase', () => ({ db: {}, auth: {}, firebaseConfigError: null }));
jest.mock('../../components/Login/useAuthUser', () => ({ __esModule: true, default: () => ({ uid: 'u1', email: 'a@b.co' }) }));
jest.mock('../../components/Header/Header', () => ({ BrandMark: () => null }));
jest.mock('../../cms/store', () => ({
  hasBackend: () => true,
  describeError: () => 'Something went wrong.',
  createItem: jest.fn(() => Promise.resolve('new1')),
  updateItem: jest.fn(() => Promise.resolve()),
  deleteItem: jest.fn(() => Promise.resolve()),
  applyOrder: jest.fn(() => Promise.resolve()),
  loadContent: jest.fn(),
  loadSocialLinks: jest.fn(() => Promise.resolve([])),
}));

const mockContent = { value: null };
jest.mock('../../cms/hooks', () => ({
  ...jest.requireActual('../../cms/hooks'),
  useAdminStatus: () => ({ status: 'admin', user: { uid: 'admin1', email: 'admin@example.com' } }),
  useContent: () => mockContent.value,
  useSocialLinks: () => [],
  clearSocialCache: () => {},
}));

const AdminLayout = require('../AdminLayout').default;
const AdminOverview = require('../Overview').default;
const AdminManager = require('../Manager').default;
const AdminCourseMonitoring = require('../CourseMonitoring').default;
const AdminCompliance = require('../Compliance').default;
const AdminAttentionReports = require('../AttentionReports').default;
const AdminWatchProgress = require('../WatchProgress').default;
const ErrorBoundary = require('../../components/ErrorBoundary').default;

const EMPTY = { courses: [], batches: [], teachers: [], dpps: [], subjects: [], chapters: [], topics: [], lectures: [], resources: [], questions: [], socialLinks: [] };
const ready = () => ({ status: 'ready', data: EMPTY, error: '', reload: jest.fn() });

const SIDEBAR_PATHS = [
  '/admin/content', '/admin/content/courses', '/admin/content/monitoring', '/admin/content/compliance', '/admin/content/watch-progress',
  '/admin/content/attention', '/admin/content/batches', '/admin/content/teachers', '/admin/content/subjects', '/admin/content/chapters',
  '/admin/content/topics', '/admin/content/lectures', '/admin/content/resources', '/admin/content/dpps', '/admin/content/questions', '/admin/content/socialLinks',
];

/** The same route tree as App.js, plus two routes that fail on purpose. */
function Portal({ extra }) {
  return (
    <Routes>
      <Route path="/admin/content" element={<AdminLayout />}>
        <Route index element={<AdminOverview />} />
        <Route path="monitoring" element={<AdminCourseMonitoring />} />
        <Route path="compliance" element={<AdminCompliance />} />
        <Route path="attention" element={<AdminAttentionReports />} />
        <Route path="watch-progress" element={<AdminWatchProgress />} />
        {extra}
        <Route path=":section" element={<AdminManager />} />
      </Route>
    </Routes>
  );
}
const open = (path, extra) => render(<MemoryRouter initialEntries={[path]}><Portal extra={extra} /></MemoryRouter>);
const side = () => document.getElementById('adm-sidebar');
const mainEl = () => document.getElementById('main');
const clickMenu = (name) => fireEvent.click(within(side()).getByRole('link', { name }));

const realScrollTo = window.scrollTo;
let errorSpy;
beforeEach(() => {
  mockContent.value = ready();
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  window.scrollTo = realScrollTo;
  errorSpy.mockRestore();
  cleanup();
});

describe('opening any Admin section directly (like a refresh or a bookmark)', () => {
  test.each(SIDEBAR_PATHS)('%s renders the portal, not a blank page', async (path) => {
    open(path);
    await waitFor(() => expect(mainEl()).toBeTruthy());
    expect(side()).toBeTruthy();
    expect(mainEl().textContent.length).toBeGreaterThan(0);
    expect(screen.queryByText('This admin section could not be shown')).toBeNull();
  });
});

describe('client-side navigation between Admin sections', () => {
  const LABELS = ['Overview', 'Courses', 'Free / paid & monitoring', 'Compliance', 'Lecture watch progress', 'Attention estimates', 'Batches', 'Teachers', 'Manage Subjects', 'Manage Chapters', 'Manage Topics', 'Manage Lectures', 'Notes & PDFs', 'DPP', 'Practice Questions', 'Social Links & Contact'];

  test('every sidebar link opens its section, twice over, without a refresh', async () => {
    open('/admin/content');
    for (let round = 0; round < 2; round += 1) {
      for (const label of LABELS) {
        clickMenu(label);
        await waitFor(() => expect(mainEl().textContent.length).toBeGreaterThan(0));
        expect(side()).toBeTruthy(); // the shell is still there
        expect(screen.queryByText('This admin section could not be shown')).toBeNull();
      }
    }
  });

  test('REGRESSION: the crash. scrollTo returns a Promise (as in current Chromium) and navigation still works', async () => {
    window.scrollTo = jest.fn(() => Promise.resolve());
    open('/admin/content');
    for (const label of ['Courses', 'Free / paid & monitoring', 'Compliance', 'Lecture watch progress', 'Overview', 'Manage Lectures']) {
      clickMenu(label);
      await waitFor(() => expect(mainEl().textContent.length).toBeGreaterThan(0));
      expect(side()).toBeTruthy();
    }
    expect(window.scrollTo).toHaveBeenCalled();
    expect(screen.queryByText('This admin section could not be shown')).toBeNull();
    // React must not have reported "An effect function must not return anything besides a function".
    expect(errorSpy.mock.calls.map((c) => String(c[0])).join('\n')).not.toMatch(/effect function must not return/i);
  });

  test('a scrollTo that throws does not break navigation either', async () => {
    window.scrollTo = jest.fn(() => { throw new Error('scroll blocked'); });
    open('/admin/content');
    clickMenu('Courses');
    await waitFor(() => expect(mainEl().textContent.length).toBeGreaterThan(0));
    clickMenu('Batches');
    await waitFor(() => expect(side()).toBeTruthy());
    expect(screen.queryByText('This admin section could not be shown')).toBeNull();
  });

  test('the mobile drawer closes when the section changes', async () => {
    open('/admin/content');
    fireEvent.click(screen.getByLabelText('Open menu'));
    expect(side().className).toContain('is-open');
    clickMenu('Courses');
    await waitFor(() => expect(side().className).not.toContain('is-open'));
  });
});

describe('a section that fails does not blank the page', () => {
  function Throws() { throw new Error('render boom'); }
  function BadEffect() {
    React.useEffect(() => ({ not: 'a function' }), []); // an effect that returns a non-function, the original bug class
    return <p>bad effect section</p>;
  }
  const extra = [<Route key="boom" path="boom" element={<Throws />} />, <Route key="bad" path="bad" element={<BadEffect />} />];
  const Nav = () => <nav><Link to="/admin/content/boom">go boom</Link></nav>; void Nav;

  test('a render error shows a message inside the portal, keeps the sidebar, and the next click recovers', async () => {
    open('/admin/content/boom', extra);
    expect(await screen.findByText('This admin section could not be shown')).toBeTruthy();
    expect(side()).toBeTruthy();
    clickMenu('Courses');
    await waitFor(() => expect(screen.queryByText('This admin section could not be shown')).toBeNull());
    expect(mainEl().textContent.length).toBeGreaterThan(0);
  });

  test('an effect whose cleanup is not a function is contained by the boundary and the sidebar still works', async () => {
    open('/admin/content/bad', extra);
    await waitFor(() => expect(screen.queryByText('bad effect section') || screen.queryByText('This admin section could not be shown')).toBeTruthy());
    clickMenu('Teachers'); // leaving the section runs the bad "cleanup"
    await waitFor(() => expect(side()).toBeTruthy());
    clickMenu('Batches');
    await waitFor(() => expect(mainEl().textContent.length).toBeGreaterThan(0));
    expect(side()).toBeTruthy();
  });

  test('"Try again" re-renders the section', async () => {
    let fail = true;
    const Flaky = () => { if (fail) throw new Error('first time'); return <p>recovered content</p>; };
    open('/admin/content/flaky', [<Route key="f" path="flaky" element={<Flaky />} />]);
    expect(await screen.findByText('This admin section could not be shown')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('recovered content')).toBeTruthy();
  });
});

describe('loading and Firestore error states stay inside the portal', () => {
  test('while content loads: a notice, the sidebar and the section frame are all present', async () => {
    mockContent.value = { status: 'loading', data: EMPTY, error: '', reload: jest.fn() };
    open('/admin/content/courses');
    expect(await screen.findByText('Loading content…')).toBeTruthy();
    expect(side()).toBeTruthy();
    clickMenu('Teachers'); // navigation works while loading
    await waitFor(() => expect(mainEl()).toBeTruthy());
  });

  test('when Firestore fails (blocked, offline, permission): a clear error with Try again, not a blank screen', async () => {
    const reload = jest.fn();
    mockContent.value = { status: 'error', data: EMPTY, error: 'Could not reach the database. Check your connection (an ad blocker can block it) and try again.', reload, code: 'unavailable' };
    open('/admin/content');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the database');
    expect(side()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalledTimes(1);
    clickMenu('Courses');
    await waitFor(() => expect(mainEl().textContent.length).toBeGreaterThan(0));
    expect(side()).toBeTruthy();
  });
});

describe('ErrorBoundary', () => {
  const Boom = ({ boom }) => { if (boom) throw new Error('x'); return <p>fine</p>; };

  test('shows a message instead of unmounting everything, and writes the error only to the console', () => {
    render(<div><p>outside stays</p><ErrorBoundary title="Custom title"><Boom boom /></ErrorBoundary></div>);
    expect(screen.getByRole('alert')).toHaveTextContent('Custom title');
    expect(screen.getByText('outside stays')).toBeTruthy();
    expect(errorSpy.mock.calls.some((c) => String(c[0]).includes('[ARYA PATHSHALA] A screen failed to render'))).toBe(true);
  });

  test('resets when resetKey changes (navigation) but not on unrelated re-renders', () => {
    const { rerender } = render(<ErrorBoundary resetKey="/a"><Boom boom /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(<ErrorBoundary resetKey="/a"><Boom boom /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(<ErrorBoundary resetKey="/b"><Boom boom={false} /></ErrorBoundary>);
    expect(screen.getByText('fine')).toBeTruthy();
  });

  test('children render normally when nothing fails', () => {
    render(<ErrorBoundary><Boom boom={false} /></ErrorBoundary>);
    expect(screen.getByText('fine')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
