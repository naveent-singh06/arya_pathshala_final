import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, firebaseConfigError } from './firebase';
import { useAdminStatus } from '../../cms/hooks';
import styles from './Login.module.css';

// Authentication is Firebase email/password; authorization is the signed admin claim.
// AdminLayout and Firestore independently enforce the same claim.
export default function AdminLogin() {
  const admin = useAdminStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (admin.status === 'admin') return <Navigate to="/admin/content" replace />;
  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    if (!auth) return setError('Admin sign-in is not configured.');
    if (!email.trim() || !password) return setError('Enter your admin email and password.');
    setBusy(true);
    setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword('');
    } catch (err) {
      setError('Admin sign-in failed. Check your email and password and try again.');
    } finally { setBusy(false); }
  };
  return <main className={styles.page}>
    <div className={styles.loginContainer}>
      <h1>Admin Login</h1>
      <p>For authorised Arya Pathshala faculty and content administrators only.</p>
      {firebaseConfigError && <p className={styles.error} role="alert">Admin sign-in is not available in this deployment.</p>}
      {admin.status === 'loading' && <p role="status">Checking admin access…</p>}
      {admin.status === 'denied' && <p className={styles.error} role="alert">This account does not have admin access. Sign in with an authorised admin account.</p>}
      <form onSubmit={submit} className={styles.loginForm}>
        <div className={styles.formGroup}><label htmlFor="admin-email">Admin email address</label><input id="admin-email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></div>
        <div className={styles.formGroup}><label htmlFor="admin-password">Password</label><input id="admin-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></div>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button type="submit" disabled={busy || !auth || admin.status === 'loading'} className={styles.submitBtn}>{busy ? 'Signing in…' : 'Sign in as Admin'}</button>
      </form>
      <p className={styles.switchLine}><Link to="/">Back to home</Link> · <Link to="/login">Student login</Link></p>
    </div>
  </main>;
}
