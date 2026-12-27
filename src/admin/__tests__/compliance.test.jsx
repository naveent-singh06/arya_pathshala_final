import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

jest.mock('lucide-react', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/Login/firebase', () => ({ db: {}, auth: { currentUser: { getIdToken: () => Promise.resolve('tok') } }, firebaseConfigError: null }));

const Compliance = require('../Compliance').default;
const { createComplianceClient } = require('../complianceApi');

const T = Date.UTC(2026, 10, 20);
const row = (uid, x = {}) => ({ uid, courseId: 'class-10', category: 'pending', status: 'pending_guardian', declaredAgeBand: '13to17', verifiedAgeBand: null, ageVerified: false, ageRejected: false, guardianStatus: 'pending', consentExpiresAtMs: T + 86400000 * 100, guardianExpiresAtMs: null, revokedAtMs: null, updatedAtMs: T, policyVersion: 'draft-0', ...x });
const rows = [row('alice'), row('bob', { category: 'verified', status: 'active', declaredAgeBand: '18plus', verifiedAgeBand: '18plus', ageVerified: true, guardianStatus: 'not_required' }), row('carol', { category: 'withdrawn', status: 'revoked', revokedAtMs: T })];
const counts = { all: 3, pending: 1, verified: 1, rejected: 0, expired: 0, withdrawn: 1 };

function fakeClient(over = {}) {
  const c = {
    list: jest.fn((filter) => Promise.resolve({ ok: true, counts, rows: filter === 'all' ? rows : rows.filter((r) => r.category === filter) })),
    audit: jest.fn((t) => Promise.resolve({ ok: true, events: t.type ? [] : [{ type: 'age_verified', atMs: T, by: 'root', method: 'admin_review', evidenceRef: 'ticket-9', reason: 'Checked record' }] })),
    verifyAge: jest.fn(() => Promise.resolve({ ok: true })),
    verifyGuardian: jest.fn(() => Promise.resolve({ ok: true })),
    withdrawGuardian: jest.fn(() => Promise.resolve({ ok: true })),
    retentionPlan: jest.fn(() => Promise.resolve({ ok: true, plan: { policyDefined: false, deletionEnabled: false, consents: 0, auditEvents: 0 }, policy: { consentRevokedDays: null, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: null } })),
    retentionRun: jest.fn(() => Promise.resolve({ ok: true, ran: true, counts: { consents: 2, auditEvents: 1 } })),
    ...over,
  };
  return c;
}
// Looking at records needs a reason first (the server records it); the helper types one and opens the page.
const show = (client) => {
  const view = render(<Compliance makeClient={() => client} />);
  fireEvent.change(screen.getByLabelText('Reason for viewing'), { target: { value: 'Routine review' } });
  fireEvent.click(screen.getByText('Open compliance records'));
  return view;
};

test('shows the DRAFT and not-active warnings, and one row per record with declared and verified age, guardian, expiry, status', async () => {
  show(fakeClient());
  expect(await screen.findByText('alice')).toBeInTheDocument();
  expect(screen.getByText(/DRAFT\. Camera tracking is switched off for everyone/i)).toBeInTheDocument();
  expect(screen.getByText(/does not mean the school complies with any law/i)).toBeInTheDocument();
  const a = screen.getByText('alice').closest('tr');
  expect(within(a).getByText('13 to 17')).toBeInTheDocument(); // declared
  expect(within(a).getByText('Not verified')).toBeInTheDocument(); // verified
  expect(within(a).getByText('Waiting')).toBeInTheDocument();
  const b = screen.getByText('bob').closest('tr');
  expect(within(b).getAllByText('18 or older').length).toBe(2);
  expect(within(b).getByText('Verified', { selector: 'span.ap-badge' })).toBeInTheDocument();
  expect(within(screen.getByText('carol').closest('tr')).getByText('Withdrawn', { selector: 'span.ap-badge' })).toBeInTheDocument();
});

test('filters ask the server for each bucket and show counts', async () => {
  const client = fakeClient();
  show(client);
  await screen.findByText('alice');
  expect(screen.getByRole('option', { name: 'Pending verification (1)' })).toBeInTheDocument();
  for (const f of ['pending', 'verified', 'rejected', 'expired', 'withdrawn']) {
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: f } });
    await waitFor(() => expect(client.list).toHaveBeenLastCalledWith(f, 'Routine review'));
  }
  fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'rejected' } });
  expect(await screen.findByText('No records match this filter.')).toBeInTheDocument(); // an empty bucket says so
});

test('a server refusal (for example a non-admin) shows an error and no records', async () => {
  show(fakeClient({ list: jest.fn(() => Promise.resolve({ ok: false, status: 403, error: 'Administrator access is required.' })) }));
  expect(await screen.findByText('Administrator access is required.')).toBeInTheDocument();
  expect(screen.queryByText('alice')).toBeNull();
});

test('reviewing a record shows its audit history with admin, method, evidence and reason', async () => {
  const client = fakeClient();
  show(client);
  fireEvent.click(await screen.findByLabelText('Review alice class-10'));
  expect(await screen.findByText('Age verified')).toBeInTheDocument();
  expect(screen.getByText(/by admin root/)).toBeInTheDocument();
  expect(screen.getByText('Method: admin_review')).toBeInTheDocument();
  expect(screen.getByText('Evidence reference: ticket-9')).toBeInTheDocument();
  expect(screen.getByText('Reason: Checked record')).toBeInTheDocument();
  expect(client.audit).toHaveBeenCalledWith({ targetUid: 'alice', courseId: 'class-10' }, 'Routine review');
});

test('decisions need a reason AND a valid evidence reference, and always send method admin_review', async () => {
  const client = fakeClient();
  show(client);
  fireEvent.click(await screen.findByLabelText('Review alice class-10'));
  const verify = await screen.findByRole('button', { name: 'Verify age' });
  expect(verify).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Checked school record' } });
  expect(verify).toBeDisabled(); // evidence still missing
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'has space' } });
  expect(verify).toBeDisabled(); // not an opaque id
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'ticket-9' } });
  expect(verify).not.toBeDisabled();
  fireEvent.change(screen.getByLabelText('Verified age band'), { target: { value: '13to17' } });
  fireEvent.click(verify);
  await waitFor(() => expect(client.verifyAge).toHaveBeenCalledTimes(1));
  expect(client.verifyAge).toHaveBeenCalledWith({ targetUid: 'alice', courseId: 'class-10', reason: 'Checked school record', evidenceRef: 'ticket-9', method: 'admin_review', outcome: 'verified', verifiedAgeBand: '13to17' });
  expect(await screen.findByText(/recorded in the audit history/i)).toBeInTheDocument();
});

test('guardian approve / reject send the right outcome; an adult record has no guardian actions; withdrawn records cannot be verified', async () => {
  const client = fakeClient();
  show(client);
  fireEvent.click(await screen.findByLabelText('Review alice class-10'));
  fireEvent.change(await screen.findByLabelText(/^Reason/), { target: { value: 'Spoke to guardian' } });
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'ticket-10' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reject guardian' }));
  await waitFor(() => expect(client.verifyGuardian).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected', method: 'admin_review', targetUid: 'alice' })));
  fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Spoke again' } });
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'ticket-11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify guardian' }));
  await waitFor(() => expect(client.verifyGuardian).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'verified' })));
});

test('adult and withdrawn records', async () => {
  show(fakeClient());
  fireEvent.click(await screen.findByLabelText('Review bob class-10'));
  fireEvent.change(await screen.findByLabelText(/^Reason/), { target: { value: 'Checked record' } });
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'ticket-1' } });
  expect(screen.getByRole('button', { name: 'Verify guardian' })).toBeDisabled();
  expect(screen.getByText(/apply only to students under 18/i)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Review carol class-10'));
  expect(await screen.findByText(/consent was withdrawn/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Verify age' })).toBeDisabled();
});

test('a server error on a decision is shown and nothing claims success', async () => {
  const client = fakeClient({ verifyAge: jest.fn(() => Promise.resolve({ ok: false, status: 403, error: 'You cannot verify your own consent. Ask another administrator.' })) });
  show(client);
  fireEvent.click(await screen.findByLabelText('Review alice class-10'));
  fireEvent.change(await screen.findByLabelText(/^Reason/), { target: { value: 'Checked record' } });
  fireEvent.change(screen.getByLabelText(/^Evidence reference/), { target: { value: 'ticket-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify age' }));
  expect(await screen.findByText(/cannot verify your own consent/i)).toBeInTheDocument();
  expect(screen.queryByText(/recorded in the audit history/i)).toBeNull();
});

test('retention: shows configuration and a dry-run; deletion is unavailable by default and nothing runs', async () => {
  const client = fakeClient();
  show(client);
  expect(await screen.findByText(/No retention period is set, so nothing would be deleted/i)).toBeInTheDocument();
  expect(screen.getAllByText('Not set (kept)').length).toBe(4);
  expect(screen.getByRole('button', { name: /Run deletion/i })).toBeDisabled();
  expect(screen.getByText(/no retention period is set\./i)).toBeInTheDocument();
  expect(client.retentionRun).not.toHaveBeenCalled();
  expect(screen.getByText('No runs yet.')).toBeInTheDocument();
});

test('retention run needs the server switch, a reason and typing DELETE; then shows counts and history', async () => {
  const enabled = { ok: true, plan: { policyDefined: true, deletionEnabled: true, consents: 2, auditEvents: 1 }, policy: { consentRevokedDays: 30, consentExpiredDays: null, consentUnverifiedDays: null, auditDays: 365 } };
  const client = fakeClient({ retentionPlan: jest.fn(() => Promise.resolve(enabled)) });
  show(client);
  expect(await screen.findByText(/2 consent record\(s\) and 1 audit event\(s\) would be deleted/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Run deletion/i }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete now' })); // no reason, no phrase
  expect(await within(dialog).findByText(/give a reason/i)).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Policy clean-up' } });
  fireEvent.change(within(dialog).getByLabelText(/Type DELETE/), { target: { value: 'delete' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete now' }));
  expect(await within(dialog).findByText(/Type DELETE exactly/i)).toBeInTheDocument();
  expect(client.retentionRun).not.toHaveBeenCalled();
  fireEvent.change(within(dialog).getByLabelText(/Type DELETE/), { target: { value: 'DELETE' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete now' }));
  await waitFor(() => expect(client.retentionRun).toHaveBeenCalledWith({ confirm: true, reason: 'Policy clean-up' }));
  expect(await screen.findByText(/Deleted 2 consent record\(s\) and 1 audit event\(s\)/i)).toBeInTheDocument();
});

test('the compliance client sends the admin token, never throws, and reports server errors', async () => {
  const calls = [];
  const fetchImpl = jest.fn((url, init) => { calls.push({ url, init }); return Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ error: 'Administrator access is required.', code: 'forbidden' }) }); });
  const c = createComplianceClient({ getToken: () => Promise.resolve('tok'), fetchImpl });
  const r = await c.list('pending');
  expect(r).toMatchObject({ ok: false, status: 403, error: 'Administrator access is required.' });
  expect(calls[0].url).toBe('/api/consent');
  expect(calls[0].init.headers.Authorization).toBe('Bearer tok');
  expect(JSON.parse(calls[0].init.body)).toEqual({ action: 'admin_list_consents', filter: 'pending' });
  expect((await createComplianceClient({ getToken: () => Promise.resolve(null), fetchImpl }).list()).ok).toBe(false);
  expect((await createComplianceClient({ getToken: () => Promise.resolve('t'), fetchImpl: () => Promise.reject(new Error('x')) }).list()).ok).toBe(false);
});
