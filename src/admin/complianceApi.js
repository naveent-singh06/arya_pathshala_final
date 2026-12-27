import { getAppCheckHeaders } from '../components/Login/appCheck';

// Admin-only calls to /api/consent. The SERVER checks the signed admin claim on every call (and rejects a
// revoked session); hiding this page from students is a convenience, not the protection.
// Never throws: a failure comes back as { ok: false } with a message safe to show.

export const COMPLIANCE_ENDPOINT = '/api/consent';

export function createComplianceClient({ getToken, fetchImpl, endpoint = COMPLIANCE_ENDPOINT }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  async function post(payload) {
    try {
      const token = await getToken();
      if (!token) return { ok: false, status: 401, error: 'Please sign in again.' };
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
      return res.ok ? { ok: true, status: res.status, ...body } : { ok: false, status: res.status, code: body.code, error: body.error || 'The request failed.' };
    } catch (e) {
      return { ok: false, status: 0, error: 'Could not reach the server.' };
    }
  }
  return {
    list: (filter = 'all', reason) => post({ action: 'admin_list_consents', filter, reason }),
    audit: (target, reason) => post({ action: 'admin_list_audit', ...target, reason }),
    verifyAge: (p) => post({ action: 'admin_verify_age', ...p }),
    verifyGuardian: (p) => post({ action: 'admin_verify_guardian', ...p }),
    withdrawGuardian: (p) => post({ action: 'admin_withdraw_guardian', ...p }),
    listEntitlements: (reason) => post({ action: 'admin_list_entitlements', reason }),
    grantEntitlement: (p) => post({ action: 'admin_grant_entitlement', ...p }),
    revokeEntitlement: (p) => post({ action: 'admin_revoke_entitlement', ...p }),
    setDemoLecture: (p) => post({ action: 'admin_set_demo_lecture', ...p }),
    clearDemoLecture: (p) => post({ action: 'admin_clear_demo_lecture', ...p }),
    retentionPlan: () => post({ action: 'admin_retention_plan' }),
    retentionRun: (p) => post({ action: 'admin_retention_run', ...p }),
  };
}
