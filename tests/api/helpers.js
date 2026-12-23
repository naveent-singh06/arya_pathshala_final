'use strict';

const { EventEmitter } = require('node:events');

/** A minimal stand-in for Node's ServerResponse. */
class MockRes extends EventEmitter {
  constructor() {
    super();
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.writableEnded = false;
    this.destroyed = false;
  }
  setHeader(k, v) {
    this.headers[k.toLowerCase()] = v;
  }
  flushHeaders() {}
  write(chunk) {
    this.chunks.push(String(chunk));
    return true;
  }
  end(chunk) {
    if (chunk) this.chunks.push(String(chunk));
    this.writableEnded = true;
    this.emit('close');
  }
  get text() {
    return this.chunks.join('');
  }
  get json() {
    return JSON.parse(this.text);
  }
  get events() {
    return this.text
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  }
}

function makeReq({ method = 'POST', token = 'good-token', body } = {}) {
  return {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body,
  };
}

const validBody = (extra = {}) => ({
  messages: [{ role: 'user', content: 'What is photosynthesis?' }],
  subject: 'biology',
  classLevel: 'neet',
  language: 'english',
  ...extra,
});

/** Builds a fetch() stand-in that streams the given SSE lines. */
function sseFetch(lines, { ok = true, status = 200, errorText = '' } = {}) {
  return async () => {
    if (!ok) {
      return { ok: false, status, text: async () => errorText };
    }
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(`${line}\n\n`));
        controller.close();
      },
    });
    return { ok: true, status: 200, body };
  };
}

const sseChunk = (text, finish = null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish }] })}`;

/**
 * Seed data helper: gives each student an active, long-lived entitlement (the server-written record that proves paid access,
 * see api/_lib/entitlement.js) for every course in `data`. Free/unclassified courses are still refused by the monitoring rule.
 */
function withEntitlements(data, uids = ['alice', 'bob', 'kid', 's1', 's2', 's3', 's4', 's5', 's6'], expiresAtMs = Date.UTC(2040, 0, 1)) {
  const out = { ...data };
  Object.keys(data).filter((k) => /^courses\/[^/]+$/.test(k)).forEach((k) => {
    const courseId = k.split('/')[1];
    uids.forEach((uid) => { out[`entitlements/${uid}_${courseId}`] = { uid, courseId, status: 'active', grantedBy: 'root', grantedAtMs: 0, expiresAtMs }; });
  });
  return out;
}

module.exports = { MockRes, makeReq, validBody, sseFetch, sseChunk, withEntitlements };
