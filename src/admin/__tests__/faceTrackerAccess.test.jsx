import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));

const FaceTrackerAccess = require('../FaceTrackerAccess').default;
const DemoNotice = require('../../engagement/faceTracker/DemoNotice').default;

const okClient = () => ({
  listEntitlements: jest.fn(() => Promise.resolve({ ok: true, rows: [{ uid: 'stu1', courseId: 'neet', status: 'active', expiresAtMs: 4102444800000, grantedAtMs: 1 }] })),
  grantEntitlement: jest.fn(() => Promise.resolve({ ok: true })),
  revokeEntitlement: jest.fn(() => Promise.resolve({ ok: true })),
  setDemoLecture: jest.fn(() => Promise.resolve({ ok: true })),
  clearDemoLecture: jest.fn(() => Promise.resolve({ ok: true })),
});
const type = (label, value) => fireEvent.change(screen.getByLabelText(new RegExp(label)), { target: { value } });

describe('FaceTrackerAccess (admin)', () => {
  test('buttons stay disabled until the reason and the inputs are valid', () => {
    render(<FaceTrackerAccess client={okClient()} />);
    expect(screen.getByRole('button', { name: 'Grant access' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Set demo lecture' })).toBeDisabled();
    type('Audit note for paid', 'Fee checked');
    type('Student account ID', 'bad id!');
    expect(screen.getByRole('button', { name: 'Grant access' })).toBeDisabled();
    type('Student account ID', 'stu1');
    expect(screen.getByRole('button', { name: 'Grant access' })).toBeEnabled();
    type('Days of access', 'abc');
    expect(screen.getByRole('button', { name: 'Grant access' })).toBeDisabled();
  });

  test('grants NEET access only (the course is fixed) and shows the audited result', async () => {
    const client = okClient();
    render(<FaceTrackerAccess client={client} />);
    type('Audit note for paid', 'Fee checked offline');
    type('Student account ID', 'stu1');
    fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    await waitFor(() => expect(client.grantEntitlement).toHaveBeenCalledWith({ targetUid: 'stu1', courseId: 'neet', days: 30, reason: 'Fee checked offline' }));
    expect(await screen.findByText(/Paid access saved/)).toBeTruthy();
  });

  test('lists, revokes and designates the single demo lecture; server errors are shown, not hidden', async () => {
    const client = okClient();
    render(<FaceTrackerAccess client={client} />);
    type('Audit note for paid', 'Weekly review');
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    expect(await screen.findByText('stu1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke access for stu1' }));
    await waitFor(() => expect(client.revokeEntitlement).toHaveBeenCalledWith({ targetUid: 'stu1', courseId: 'neet', reason: 'Weekly review' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Revoke access for stu1' })).toBeNull());

    type('Lecture ID', 'LFREE1');
    fireEvent.click(screen.getByRole('button', { name: 'Set demo lecture' }));
    await waitFor(() => expect(client.setDemoLecture).toHaveBeenCalledWith({ lectureId: 'LFREE1', reason: 'Weekly review' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove demo lecture' }));
    await waitFor(() => expect(client.clearDemoLecture).toHaveBeenCalledWith({ reason: 'Weekly review' }));

    client.grantEntitlement.mockResolvedValueOnce({ ok: false, error: 'The course must be published and classified as Paid first.' });
    type('Student account ID', 'stu2');
    fireEvent.click(screen.getByRole('button', { name: 'Grant access' }));
    expect(await screen.findByText(/classified as Paid/)).toBeTruthy();
  });
});

describe('FaceTrackerAccess: entitlement erasure is not offered', () => {
  test('says plainly that erasure is blocked until a trusted verifier exists, and renders no erase or delete control', async () => {
    const client = okClient();
    render(<FaceTrackerAccess client={client} />);
    expect(screen.getByText(/is blocked/i)).toBeTruthy();
    expect(screen.getByText(/no erase button here/i)).toBeTruthy();
    expect(screen.getByText(/independent, trusted way to verify/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /erase|delete/i })).toBeNull();
    expect(screen.queryByLabelText(/evidence/i)).toBeNull(); // no field that would suggest a typed reference is enough
    // even with a list shown, no row offers erasure
    fireEvent.change(screen.getByLabelText(/Audit note for paid/), { target: { value: 'Weekly review' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    await screen.findByText('stu1');
    expect(screen.queryByRole('button', { name: /erase|delete/i })).toBeNull();
    expect(Object.keys(client).some((k) => /erase/i.test(k))).toBe(false);
  });
});

describe('DemoNotice (student)', () => {
  const lecture = { id: 'L1' };
  const clientWith = (r) => ({ demoStatus: jest.fn(() => (r instanceof Error ? Promise.reject(r) : Promise.resolve(r))) });

  test('shows the labelled, camera-free notice only when the server says this lecture is the demo', async () => {
    const client = clientWith({ ok: true, status: 200, body: { ok: true, demo: true, label: 'Demonstration only. No camera is used and nothing is recorded or counted as attendance.' } });
    render(<DemoNotice lecture={lecture} getToken={() => Promise.resolve('t')} client={client} />);
    expect(await screen.findByText(/Demonstration only/)).toBeTruthy();
    expect(client.demoStatus).toHaveBeenCalledWith('L1');
  });

  test.each([
    ['not the demo', { ok: true, status: 200, body: { ok: true, demo: false } }],
    ['signed out / refused', { ok: false, status: 401, body: {} }],
    ['an odd value', { ok: true, status: 200, body: { demo: 'true' } }],
    ['a network failure', new Error('offline')],
  ])('shows nothing when %s', async (_n, r) => {
    const client = clientWith(r);
    const { container } = render(<DemoNotice lecture={lecture} getToken={() => Promise.resolve('t')} client={client} />);
    await waitFor(() => expect(client.demoStatus).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe('');
  });
});
