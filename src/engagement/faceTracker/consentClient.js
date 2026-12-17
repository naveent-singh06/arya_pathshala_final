import { getAppCheckHeaders } from '../../components/Login/appCheck';

// Talks to /api/consent. It never throws into the page; any failure is reported as { ok: false } and the
// caller must treat that as "tracking OFF".

export const CONSENT_ENDPOINT = '/api/consent';

export function createConsentClient({ getToken, fetchImpl, endpoint = CONSENT_ENDPOINT }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  async function post(payload) {
    try {
      const token = await getToken();
      if (!token) return { ok: false, status: 401, body: {} };
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(await getAppCheckHeaders()) },
        body: JSON.stringify(payload),
      });
      let body = {};
      try {
        body = await res.json();
      } catch (e) {
        body = {};
      }
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      return { ok: false, status: 0, body: {} };
    }
  }
  return {
    eligibility: (lectureId) => post({ action: 'eligibility', lectureId }),
    record: ({ lectureId, ageBand, policyVersion }) => post({ action: 'record', lectureId, ageBand, studentAssent: true, policyVersion }),
    revoke: (courseId) => post({ action: 'revoke', courseId }),
    demoStatus: (lectureId) => post({ action: 'demo_status', lectureId }),
  };
}
