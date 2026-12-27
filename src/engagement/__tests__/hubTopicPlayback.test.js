import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/Login/firebase', () => ({ db: {}, auth: { currentUser: { getIdToken: () => Promise.resolve('tok') } }, firebaseConfigError: null }));
jest.mock('../../cms/userData', () => ({ loadNote: jest.fn(() => Promise.resolve('')), saveNote: jest.fn(), deleteNote: jest.fn(), useHubProgress: () => ({ progress: {}, actions: null }) }));
jest.mock('../youtubeApi', () => ({ loadYouTubeApi: jest.fn() }));

const { loadYouTubeApi } = require('../youtubeApi');
const { HubContext } = require('../../pages/hub/HubContext');
const HubTopic = require('../../pages/hub/HubTopic').default;

const base = {
  subjects: [{ id: 's1', classId: 'class-10', name: 'Mathematics', status: 'published', order: 1 }],
  chapters: [{ id: 'c1', classId: 'class-10', subjectId: 's1', title: 'Real Numbers', status: 'published', order: 1 }],
  topics: [{ id: 't1', classId: 'class-10', subjectId: 's1', chapterId: 'c1', title: 'Euclid Lemma', difficulty: 'Easy', status: 'published', order: 1 }],
  lectures: [{ id: 'l1', classId: 'class-10', subjectId: 's1', chapterId: 'c1', topicId: 't1', title: 'Lecture One', youtubeVideoId: 'dQw4w9WgXcQ', status: 'published', order: 1 }],
  resources: [], questions: [], dpps: [], teachers: [],
  batches: [{ id: 'b1', classId: 'class-10', name: 'Board', subjectIds: ['s1'], status: 'published', order: 1 }],
  courses: [],
};

function show(overrides = {}, user = { uid: 'u1' }) {
  const data = { ...base, ...overrides };
  return render(
    <HubContext.Provider value={{ data, user, progress: {}, enrolled: [], isAdmin: false }}>
      <MemoryRouter initialEntries={['/hub/topic/t1']}><Routes><Route path="/hub/topic/:topicId" element={<HubTopic />} /></Routes></MemoryRouter>
    </HubContext.Provider>,
  );
}

const withLecture = (monitoring) => ({ lectures: [{ ...base.lectures[0], monitoring }] });
const SAVED_NOTE = /watch time for this lecture is saved/i;

// CRA resets mock implementations before every test, so set it here: the YouTube API never finishes loading.
beforeEach(() => loadYouTubeApi.mockImplementation(() => new Promise(() => {})));

describe('normal free-course playback is the ordinary YouTube embed', () => {
  const expectPlain = () => {
    const frame = screen.getByTitle('Lecture One');
    expect(frame.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0');
    expect(frame.getAttribute('allow')).toBe('encrypted-media; picture-in-picture; fullscreen');
    expect(loadYouTubeApi).not.toHaveBeenCalled(); // no YouTube script, no session, no tracking
    expect(screen.queryByText(SAVED_NOTE)).toBeNull();
    expect(screen.queryByTestId('ft-panel')).toBeNull(); // no Face Tracker panel, and no consent request, on free/unmonitored lectures
    expect(screen.queryByText(/camera and tracking/i)).toBeNull();
  };

  test('built-in course with no course document (unclassified)', () => {
    show(withLecture('on'));
    expectPlain();
  });
  test('course document without a free field', () => {
    show({ ...withLecture('on'), courses: [{ id: 'class-10', status: 'published', monitoring: 'on' }] });
    expectPlain();
  });
  test('course marked free, even with monitoring on at every level', () => {
    show({ ...withLecture('on'), courses: [{ id: 'class-10', status: 'published', free: true, monitoring: 'on' }], batches: [{ ...base.batches[0], monitoring: 'on' }] });
    expectPlain();
  });
  test('paid course with monitoring off', () => {
    show({ ...withLecture('inherit'), courses: [{ id: 'class-10', status: 'published', free: false, monitoring: 'off' }] });
    expectPlain();
  });
  test('paid, monitoring on, but the student is signed out', () => {
    show({ ...withLecture('inherit'), courses: [{ id: 'class-10', status: 'published', free: false, monitoring: 'on' }] }, null);
    expectPlain();
  });
});

test('a paid course with monitoring on uses the tracked player and says so', async () => {
  show({ ...withLecture('inherit'), courses: [{ id: 'class-10', status: 'published', free: false, monitoring: 'on' }] });
  await waitFor(() => expect(loadYouTubeApi).toHaveBeenCalledTimes(1));
  expect(screen.getByText(SAVED_NOTE)).toBeTruthy();
  expect(screen.getByText(/no camera is used/i)).toBeTruthy();
});

test('a lecture can switch monitoring on or off inside a paid course', async () => {
  const course = [{ id: 'class-10', status: 'published', free: false, monitoring: 'on' }];
  show({ ...withLecture('off'), courses: course });
  expect(screen.getByTitle('Lecture One')).toBeTruthy();
  expect(loadYouTubeApi).not.toHaveBeenCalled();
});

test('a monitored lecture shows the Face Tracker panel BELOW the player, not over it, and calls no camera API', async () => {
  const gum = jest.fn();
  Object.defineProperty(global.navigator, 'mediaDevices', { value: { getUserMedia: gum }, configurable: true });
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, eligible: false, reasons: ['workflow_unavailable'], consent: { status: 'none' }, courseId: 'class-10' }) }));
  const { container } = show({ ...withLecture('inherit'), courses: [{ id: 'class-10', status: 'published', free: false, monitoring: 'on' }] });
  const panel = await screen.findByTestId('ft-panel');
  const video = container.querySelector('.ap-video');
  expect(video.contains(panel)).toBe(false); // never inside the player box
  expect(video.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // after it
  expect(await screen.findByText(/Camera tracking is currently disabled by the administrator/i)).toBeTruthy();
  expect(gum).not.toHaveBeenCalled();
  expect(global.fetch.mock.calls.every(([url]) => url === '/api/consent')).toBe(true);
});
