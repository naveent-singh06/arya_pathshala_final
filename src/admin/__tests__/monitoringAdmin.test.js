import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/Login/firebase', () => ({ db: {}, auth: {}, firebaseConfigError: null }));
jest.mock('../../cms/store', () => ({
  hasBackend: () => true,
  describeError: () => 'Something went wrong.',
  createItem: jest.fn(() => Promise.resolve('new1')),
  updateItem: jest.fn(() => Promise.resolve()),
  deleteItem: jest.fn(() => Promise.resolve()),
  applyOrder: jest.fn(() => Promise.resolve()),
  saveCourseClassification: jest.fn(() => Promise.resolve()),
}));

const store = require('../../cms/store');
const { MANAGERS } = require('../configs');
const { AdminContext } = require('../AdminContext');
const Manager = require('../Manager').default;
const CourseMonitoring = require('../CourseMonitoring').default;

beforeEach(() => {
  store.createItem.mockImplementation(() => Promise.resolve('new1'));
  store.updateItem.mockImplementation(() => Promise.resolve());
  store.saveCourseClassification.mockImplementation(() => Promise.resolve());
});

const ctx = (data, ui) => (
  <AdminContext.Provider value={{ user: { uid: 'admin1' }, content: { data, reload: jest.fn(), status: 'ready' } }}>
    <MemoryRouter>{ui}</MemoryRouter>
  </AdminContext.Provider>
);

describe('course form data', () => {
  const build = (form) => MANAGERS.courses.build({ title: 'Foundation', ...form });

  test('a new course defaults to free with monitoring off', () => {
    const { errors, data } = build({ free: 'free', monitoring: 'off' });
    expect(errors).toEqual({});
    expect(data).toMatchObject({ free: true, monitoring: 'off' });
  });
  test('paid with monitoring on is stored as such', () => {
    expect(build({ free: 'paid', monitoring: 'on' }).data).toMatchObject({ free: false, monitoring: 'on' });
  });
  test('monitoring cannot be switched on for a free or unclassified course', () => {
    expect(build({ free: 'free', monitoring: 'on' }).errors.monitoring).toMatch(/paid/i);
    expect(build({ free: '', monitoring: 'on' }).errors.monitoring).toMatch(/paid/i);
    expect(build({ monitoring: 'on' }).errors.monitoring).toMatch(/paid/i);
    expect(build({ free: 'free', monitoring: 'on' }).data.monitoring).toBe('off'); // and nothing "on" is ever produced
  });
  test('an unclassified course gets no free field at all (never undefined, never a guess)', () => {
    const { data } = build({ free: '', monitoring: 'off' });
    expect('free' in data).toBe(false);
    expect(Object.values(data).every((v) => v !== undefined)).toBe(true);
  });
  test('editing an old course that has no free field shows "not classified"', () => {
    const form = MANAGERS.courses.toForm({ id: 'x', title: 'Old', order: 2 });
    expect(form).toMatchObject({ free: '', monitoring: 'off', order: '2' });
    expect(MANAGERS.courses.toForm({ title: 'A', free: false, monitoring: 'on' })).toMatchObject({ free: 'paid', monitoring: 'on' });
    expect(MANAGERS.courses.toForm({ title: 'A', free: true })).toMatchObject({ free: 'free' });
  });
});

describe('batch and lecture form data', () => {
  const batch = { classId: 'class-10', name: 'Board' };
  const lecture = { classId: 'class-10', subjectId: 's', chapterId: 'c', topicId: 't', title: 'L', youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' };

  test('inherit, on and off are kept; anything else becomes inherit', () => {
    for (const [given, stored] of [['on', 'on'], ['off', 'off'], ['inherit', 'inherit'], ['', 'inherit'], [undefined, 'inherit'], ['yes', 'inherit'], [true, 'inherit']]) {
      expect(MANAGERS.batches.build({ ...batch, monitoring: given }).data.monitoring).toBe(stored);
      expect(MANAGERS.lectures.build({ ...lecture, monitoring: given }).data.monitoring).toBe(stored);
    }
  });
});

describe('Free / paid and monitoring screen', () => {
  const data = { courses: [] };

  test('lists Class 9, Class 10 and NEET as not classified, with monitoring locked off', () => {
    render(ctx(data, <CourseMonitoring />));
    for (const t of ['Class 9', 'Class 10', 'NEET']) expect(screen.getByRole('rowheader', { name: t })).toBeTruthy();
    expect(screen.getByText(/3 course\(s\) are not classified yet/i)).toBeTruthy();
    const row = screen.getByRole('rowheader', { name: 'Class 10' }).closest('tr');
    expect(within(row).getByLabelText('Free or paid').value).toBe('');
    expect(within(row).getByLabelText('Monitoring').disabled).toBe(true);
    expect(within(row).getByRole('button', { name: 'Save' }).disabled).toBe(true); // nothing to save until it is classified
  });

  test('classifying a course as paid and switching monitoring on saves exactly that', async () => {
    render(ctx(data, <CourseMonitoring />));
    const row = screen.getByRole('rowheader', { name: 'Class 10' }).closest('tr');
    fireEvent.change(within(row).getByLabelText('Free or paid'), { target: { value: 'paid' } });
    expect(within(row).getByLabelText('Monitoring').disabled).toBe(false);
    expect(within(row).getByLabelText('Monitoring').value).toBe('off'); // paid does not switch anything on by itself
    fireEvent.change(within(row).getByLabelText('Monitoring'), { target: { value: 'on' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.saveCourseClassification).toHaveBeenCalledTimes(1));
    expect(store.saveCourseClassification).toHaveBeenCalledWith({ id: 'class-10', title: 'Class 10', order: 0 }, { free: false, monitoring: 'on' }, { uid: 'admin1' });
  });

  test('choosing Paid alone saves monitoring OFF', async () => {
    render(ctx(data, <CourseMonitoring />));
    const row = screen.getByRole('rowheader', { name: 'NEET' }).closest('tr');
    fireEvent.change(within(row).getByLabelText('Free or paid'), { target: { value: 'paid' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.saveCourseClassification).toHaveBeenCalled());
    expect(store.saveCourseClassification.mock.calls[0][1]).toEqual({ free: false, monitoring: 'off' });
  });

  test('switching a paid, monitored course back to Free turns monitoring off', async () => {
    render(ctx({ courses: [{ id: 'class-9', title: 'Class 9', status: 'published', free: false, monitoring: 'on', order: 3 }] }, <CourseMonitoring />));
    const row = screen.getByRole('rowheader', { name: 'Class 9' }).closest('tr');
    expect(within(row).getByLabelText('Monitoring').value).toBe('on');
    fireEvent.change(within(row).getByLabelText('Free or paid'), { target: { value: 'free' } });
    expect(within(row).getByLabelText('Monitoring').value).toBe('off');
    expect(within(row).getByLabelText('Monitoring').disabled).toBe(true);
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.saveCourseClassification).toHaveBeenCalled());
    expect(store.saveCourseClassification.mock.calls[0][1]).toEqual({ free: true, monitoring: 'off' });
  });

  test('a failed save shows an error and does not claim success', async () => {
    store.saveCourseClassification.mockImplementation(() => Promise.reject(new Error('denied')));
    render(ctx(data, <CourseMonitoring />));
    const row = screen.getByRole('rowheader', { name: 'Class 10' }).closest('tr');
    fireEvent.change(within(row).getByLabelText('Free or paid'), { target: { value: 'free' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByRole('alert')).toBeTruthy();
    expect(within(row).queryByText('Saved.')).toBeNull();
  });

  test('a built-in course with a document is listed once', () => {
    render(ctx({ courses: [{ id: 'class-9', title: 'Class 9', status: 'published', free: true }] }, <CourseMonitoring />));
    expect(screen.getAllByRole('rowheader', { name: 'Class 9' })).toHaveLength(1);
  });
});

describe('batch and lecture forms warn about free courses', () => {
  const data = {
    courses: [], teachers: [], subjects: [{ id: 's1', classId: 'class-10', name: 'Maths', status: 'published' }], chapters: [], topics: [], batches: [], lectures: [],
  };
  test('monitoring "on" in a course that is not paid explains that it stays off', () => {
    render(ctx(data, <Manager name="batches" />));
    fireEvent.click(screen.getByRole('button', { name: /add batch/i }));
    const form = screen.getByRole('region', { name: /add batch/i });
    fireEvent.change(within(form).getByLabelText(/course \/ class/i), { target: { value: 'class-10' } });
    fireEvent.change(within(form).getByLabelText(/batch monitoring/i), { target: { value: 'on' } });
    expect(within(form).getByText(/not marked paid, so monitoring stays off/i)).toBeTruthy();
  });
  test('no warning when the course is paid', () => {
    render(ctx({ ...data, courses: [{ id: 'class-10', title: 'Class 10', status: 'published', free: false, monitoring: 'on' }] }, <Manager name="batches" />));
    fireEvent.click(screen.getByRole('button', { name: /add batch/i }));
    const form = screen.getByRole('region', { name: /add batch/i });
    fireEvent.change(within(form).getByLabelText(/course \/ class/i), { target: { value: 'class-10' } });
    fireEvent.change(within(form).getByLabelText(/batch monitoring/i), { target: { value: 'on' } });
    expect(within(form).queryByText(/not marked paid/i)).toBeNull();
  });
  test('a new batch is saved with monitoring "inherit" by default', async () => {
    render(ctx(data, <Manager name="batches" />));
    fireEvent.click(screen.getByRole('button', { name: /add batch/i }));
    const form = screen.getByRole('region', { name: /add batch/i });
    fireEvent.change(within(form).getByLabelText(/course \/ class/i), { target: { value: 'class-10' } });
    fireEvent.change(within(form).getByLabelText(/batch name/i), { target: { value: 'Board' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(store.createItem).toHaveBeenCalled());
    expect(store.createItem.mock.calls[0][1]).toMatchObject({ monitoring: 'inherit', name: 'Board' });
  });
});
