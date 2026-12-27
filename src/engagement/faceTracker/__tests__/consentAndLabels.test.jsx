import React from 'react';
import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StudentAttentionReports from '../../../pages/AttentionReports';
import AttentionReportsAdmin from '../../../admin/AttentionReports';
import ReportView from '../ReportView';
import { CONSENT_DRAFT, DRAFT_LABEL, LANGUAGES, LEGAL_OPEN_QUESTIONS, POLICY_VERSION } from '../consentText';

jest.mock('../../../components/Login/firebase', () => ({ auth: { currentUser: null } }));
jest.mock('../../../components/Login/appCheck', () => ({ getAppCheckHeaders: async () => ({}) }));

const ROOT = path.resolve(__dirname, '../../../..');
const report = { disclaimer: 'Server text.', trackedSeconds: 60, interruptions: 0, interruptedSeconds: 0, pausedSeconds: 0, percentBasis: 'x', facePresent: { seconds: 60, percent: 100 }, faceAbsent: { seconds: 0, percent: 0 }, screenFacing: { seconds: 50, percent: 83 }, lookingAway: { seconds: 10, percent: 17 }, unknown: { seconds: 0, percent: 0 } };

describe('consent draft (English and Hindi)', () => {
  const textOf = (lang) => [CONSENT_DRAFT[lang].title, CONSENT_DRAFT[lang].status, ...CONSENT_DRAFT[lang].sections.flatMap((s) => [s.heading, ...s.points])].join('\n');

  test('is labelled as a draft pending legal review in both languages and never claims approval or compliance', () => {
    expect(DRAFT_LABEL).toBe('DRAFT – PENDING LEGAL REVIEW');
    LANGUAGES.forEach(({ code }) => {
      expect(CONSENT_DRAFT[code].status).toContain(DRAFT_LABEL);
      expect(textOf(code)).not.toMatch(/lawyer[- ]approved|legally approved|compliant with|complies with|DPDP|GDPR/i);
    });
  });

  test('both languages have the same sections, and cover purpose, camera, data, retention, limits, withdrawal and choice', () => {
    const ids = (l) => CONSENT_DRAFT[l].sections.map((s) => s.id);
    expect(ids('hi')).toEqual(ids('en'));
    expect(ids('en')).toEqual(['now', 'purpose', 'camera', 'data', 'retention', 'limits', 'voluntary']);
    CONSENT_DRAFT.en.sections.forEach((s, i) => expect(CONSENT_DRAFT.hi.sections[i].points).toHaveLength(s.points.length));
    expect(/[\u0900-\u097F]/.test(textOf('hi'))).toBe(true);
  });

  test('says the camera is not in use now, that it is voluntary and revocable, and that looking at the screen proves nothing', () => {
    const en = textOf('en');
    expect(en).toMatch(/does NOT use your camera/);
    expect(en).toMatch(/never turns on by itself|never turn on by itself/i);
    expect(en).toMatch(/Withdraw my consent/);
    expect(en).toMatch(/does not prove that you are paying attention or learning/);
    expect(en).toMatch(/never used for marks, grades, ranking, attendance, punishment or discipline/);
    expect(en).toMatch(/not face recognition/i);
  });

  test('does not invent a retention period: it is an open blank for the school and its adviser', () => {
    const retention = CONSENT_DRAFT.en.sections.find((s) => s.id === 'retention').points.join(' ');
    expect(retention).toMatch(/NOT DECIDED YET/);
    expect(retention).not.toMatch(/\b\d+\s*(day|month|year)/i);
    const hi = CONSENT_DRAFT.hi.sections.find((s) => s.id === 'retention').points.join(' ');
    expect(hi).not.toMatch(/\d+\s*(दिन|महीने|साल)/);
  });

  test('unresolved legal questions are listed for the reviewer', () => {
    expect(LEGAL_OPEN_QUESTIONS.length).toBeGreaterThanOrEqual(10);
    expect(LEGAL_OPEN_QUESTIONS.join(' ')).toMatch(/under 18/);
  });

  test('the client policy version equals the server one, and is a draft id', () => {
    const server = fs.readFileSync(path.join(ROOT, 'api/_lib/consent.js'), 'utf8').match(/const POLICY_VERSION = '([^']+)'/)[1];
    expect(POLICY_VERSION).toBe(server);
    expect(POLICY_VERSION).toMatch(/^draft-/);
  });
});

describe('approximate attention labels', () => {
  test('ReportView says approximate, says looking at the screen proves nothing, and denies grade, ranking, discipline and attendance', () => {
    render(<ReportView report={report} heading="Report" />);
    const note = screen.getByTestId('ft-approximate');
    expect(note).toHaveTextContent('Approximate attention estimate');
    expect(note).toHaveTextContent(/does not prove learning or attention/);
    expect(note).toHaveTextContent(/not a grade, a ranking, a discipline mark or verified attendance/);
    expect(screen.getByText(/Approximate estimate, as a share of tracked time/)).toBeInTheDocument();
  });

  test('the admin page carries the same label and says no pictures are stored and nobody is identified', () => {
    render(<AttentionReportsAdmin makeClient={() => ({})} />);
    expect(screen.getByText('Approximate attention estimates.')).toBeInTheDocument();
    const intro = screen.getByText(/does not prove learning or attention/); // the intro paragraph itself
    expect(intro).toHaveTextContent('Approximate attention estimates.');
    expect(intro).toHaveTextContent(/does not prove learning or attention/);
    expect(intro).toHaveTextContent(/not learning scores, grades, rankings, discipline indicators or verified attendance/);
    expect(intro).toHaveTextContent(/do not name or identify any student/);
    expect(intro).toHaveTextContent(/no camera pictures or video are stored/);
  });

  test('the student report page intro says approximate, that looking at the screen proves nothing, and that it is not a grade, ranking, disciplinary decision or verified attendance', async () => {
    render(<MemoryRouter><StudentAttentionReports makeClient={() => ({ myReports: async () => ({ ok: true, body: { reports: [] } }) })} /></MemoryRouter>);
    await screen.findByText(/No reports yet/);
    const intro = screen.getByText(/does not prove that you are paying attention or learning/);
    expect(intro).toHaveTextContent('Approximate attention estimates');
    expect(intro).toHaveTextContent(/not a grade, a ranking, a disciplinary decision or verified attendance/);
    expect(intro).not.toHaveTextContent(/Rough estimates/);
  });
});
