'use strict';

// CRA loads this file only for the development server. Never proxy student
// questions or local emulator accounts to the production Firebase project.
module.exports = function setupProxy(app) {
  const env = process.env;
  const enabled = env.NODE_ENV === 'development' &&
    env.REACT_APP_LOCAL_FIREBASE_EMULATOR === 'true' &&
    env.HOST === '127.0.0.1' &&
    env.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:9099' &&
    env.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8080';
  const unavailable = (_req, res) => res.status(503).json({
    code: 'not_configured',
    error: 'Local AI Tutor requires the isolated Firebase emulators and a test AI provider key. See docs/LOCAL_DEVELOPMENT.md.'
  });
  if (!enabled) {
    app.all('/api/tutor', unavailable);
    return;
  }
  const express = require('express');
  const { initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const { getFirestore } = require('firebase-admin/firestore');
  const { createTutorHandler } = require('../api/_lib/handler');
  const { getConfig } = require('../api/_lib/config');
  const { consume } = require('../api/_lib/rateLimit');
  const localApp = initializeApp({ projectId: 'demo-arya-local' }, 'local-tutor');
  const auth = getAuth(localApp);
  const db = getFirestore(localApp);
  // Only explicitly designated test credentials can enable provider requests.
  const config = () => getConfig({ LLM_API_KEY: env.ARYA_LOCAL_LLM_API_KEY, LLM_BASE_URL: env.ARYA_LOCAL_LLM_BASE_URL, LLM_MODEL: env.ARYA_LOCAL_LLM_MODEL });
  const handler = createTutorHandler({
    getConfig: config,
    verifyIdToken: (token) => auth.verifyIdToken(token),
    consumeRateLimit: (uid, limits, nowMs) => consume(db, uid, limits, nowMs)
  });
  app.all('/api/tutor', express.json({ limit: '128kb' }), handler);
};
