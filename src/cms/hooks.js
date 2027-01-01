import { useCallback, useEffect, useState } from 'react';
import { getIdTokenResult } from 'firebase/auth';
import useAuthUser from '../components/Login/useAuthUser';
import { auth } from '../components/Login/firebase';
import { loadContent, loadPublishedQuestions, loadSocialLinks, describeError, hasBackend, withTimeout } from './store';
import { visibleData } from './model';

const EMPTY = { courses: [], batches: [], teachers: [], dpps: [], subjects: [], chapters: [], topics: [], lectures: [], resources: [], questions: [], socialLinks: [] };

/**
 * Admin status comes from the signed Firebase ID token (custom claim `admin`), never from
 * local storage, the URL or a profile field. Firestore rules check the same claim on every write.
 */
export function useAdminStatus() {
  const user = useAuthUser();
  const [state, setState] = useState({ status: auth ? 'loading' : 'unconfigured' });
  useEffect(() => {
    if (!auth) return undefined;
    let live = true;
    if (!user) {
      setState({ status: 'signedout' });
      return undefined;
    }
    setState({ status: 'loading' });
    withTimeout(getIdTokenResult(user, true), 15000)
      .then((r) => live && setState({ status: r.claims.admin === true ? 'admin' : 'denied', user }))
      .catch(() => live && setState({ status: 'denied', user }));
    return () => {
      live = false;
    };
  }, [user]);
  return state;
}

/** Content for the admin portal (all documents) or the student side (published only). */
export function useContent({ admin = false, deferQuestions = false } = {}) {
  const [state, setState] = useState({ status: hasBackend() ? 'loading' : 'unconfigured', data: EMPTY, error: '' });
  const [tick, setTick] = useState(0);
  const user = useAuthUser();
  useEffect(() => {
    if (!hasBackend()) return undefined;
    let live = true;
    setState((s) => ({ ...s, status: 'loading', error: '' }));
    loadContent({ admin, deferQuestions })
      .then((raw) => live && setState({ status: 'ready', data: admin ? raw : visibleData(raw), error: '' }))
      .catch((e) => live && setState({ status: 'error', data: EMPTY, error: describeError(e), code: e && e.code }));
    return () => {
      live = false;
    };
  }, [admin, deferQuestions, tick, user]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

let socialCache = null;
export function useSocialLinks() {
  const [links, setLinks] = useState(socialCache || []);
  useEffect(() => {
    if (!hasBackend() || socialCache) return undefined;
    let live = true;
    loadSocialLinks({ admin: false })
      .then((l) => {
        socialCache = l;
        if (live) setLinks(l);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return links;
}
export const clearSocialCache = () => {
  socialCache = null;
};

/** Cheap admin check for showing shortcuts (uses the cached token; the portal and Firestore rules enforce the real check). */
export function useIsAdmin() {
  const user = useAuthUser();
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    setAdmin(false);
    if (!user) return undefined;
    let live = true;
    withTimeout(getIdTokenResult(user), 15000).then((r) => live && setAdmin(r.claims.admin === true)).catch(() => {});
    return () => { live = false; };
  }, [user]);
  return admin;
}

export function usePublishedQuestions(topicIds, enabled) {
  const key = enabled ? JSON.stringify(topicIds.filter(Boolean)) : '';
  const [state, setState] = useState({key:'', status:'idle', questions:[]});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    setState({key, status:'loading', questions:[]});
    loadPublishedQuestions(JSON.parse(key)).then(questions => live && setState({key,status:'ready',questions})).catch(() => live && setState({key,status:'error',questions:[]}));
    return () => { live = false; };
  }, [key, retry]);
  return {...(state.key === key ? state : {status:'loading',questions:[]}), retry: () => setRetry(i=>i+1)};
}