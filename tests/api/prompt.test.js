'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSystemPrompt, buildMessages } = require('../../api/_lib/prompt');

test('system prompt states honesty and uncertainty rules', () => {
  const p = buildSystemPrompt({});
  assert.match(p, /Never invent facts/);
  assert.match(p, /not fully sure/);
  assert.match(p, /cannot browse the internet/);
});

test('system prompt covers Hindi, English and Hinglish', () => {
  assert.match(buildSystemPrompt({ language: 'hindi' }), /Devanagari/);
  assert.match(buildSystemPrompt({ language: 'english' }), /simple English/);
  assert.match(buildSystemPrompt({ language: 'hinglish' }), /Hinglish/);
  const auto = buildSystemPrompt({ language: 'auto' });
  assert.match(auto, /Hinglish/);
  assert.match(auto, /Devanagari/);
});

test('system prompt reflects subject and level', () => {
  const p = buildSystemPrompt({ subject: 'biology', classLevel: 'neet' });
  assert.match(p, /Subject focus: Biology/);
  assert.match(p, /NEET-UG/);
  assert.match(buildSystemPrompt({ classLevel: '10' }), /Class 10/);
  assert.match(buildSystemPrompt({ classLevel: '9' }), /Class 9/);
});

test('retrieved context is included only when provided', () => {
  assert.doesNotMatch(buildSystemPrompt({}), /Reference material/);
  assert.match(buildSystemPrompt({ context: 'ATP is the energy currency.' }), /ATP is the energy currency/);
});

test('buildMessages puts the system prompt first and keeps order', () => {
  const out = buildMessages({
    messages: [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ],
    subject: 'physics',
    classLevel: '10',
    language: 'auto',
  });
  assert.equal(out[0].role, 'system');
  assert.deepEqual(out.slice(1).map((m) => m.content), ['a', 'b', 'c']);
});

test('the prompt only knows Class 9, Class 10 and NEET: no JEE, Class 11 or Class 12', () => {
  for (const level of ['auto', '9', '10', 'neet', '11', '12', 'jee']) {
    const p = buildSystemPrompt({ subject: 'physics', classLevel: level });
    assert.doesNotMatch(p, /\bJEE\b|Class 11|Class 12|Class 9-12|9-12/i, `level ${level}`);
  }
  assert.match(buildSystemPrompt({}), /Class 9, Class 10 and for NEET/);
});

test('an old level (11, 12, jee) gets the same guidance as auto', () => {
  const auto = buildSystemPrompt({ subject: 'physics', classLevel: 'auto' });
  for (const old of ['11', '12', 'jee']) assert.equal(buildSystemPrompt({ subject: 'physics', classLevel: old }), auto);
});


test('visual tutoring asks for bounded concepts and does not claim web retrieval', () => {
  const p = buildSystemPrompt({});
  assert.match(p, /arya-diagram/);
  assert.match(p, /safe practical example/);
  assert.match(p, /Do not invent external links/);
  assert.match(p, /cannot browse the internet/);
});
