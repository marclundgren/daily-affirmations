import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, previewText } from './markdown';
import { advance, isComplete, Predictor } from './follow';
import { isDue, streak, dayKey, describeSchedule } from './schedule';
import type { Affirmation } from './types';

const body = `Say:

> Clear my energy of all negativity. Help me release what isn't.

Your energy **shapes your reality.**`;

test('only quoted text is spoken when a quote exists', () => {
  const doc = parseDocument(body);
  assert.deepEqual(doc.blocks.map(b => b.kind), ['p', 'quote', 'p']);
  assert.deepEqual(doc.targets, ['clear', 'my', 'energy', 'of', 'all', 'negativity', 'help', 'me', 'release', 'what', 'isnt']);
  const strong = doc.blocks[2].tokens.filter(t => t.strong).map(t => t.text).join('');
  assert.equal(strong, 'shapes your reality.');
});

test('all text is spoken when there is no quote', () => {
  const doc = parseDocument('- I am **enough**\n- I am calm');
  assert.deepEqual(doc.targets, ['i', 'am', 'enough', 'i', 'am', 'calm']);
  assert.equal(doc.blocks.length, 2);
});

test('preview prefers the quote', () => {
  assert.equal(previewText(body), "Clear my energy of all negativity. Help me release what isn't.");
});

test('follow-along tolerates filler, drops and near-misses', () => {
  const { targets } = parseDocument(body);
  assert.equal(advance(targets, 0, 'um clear my energy'), 3);
  assert.equal(advance(targets, 3, 'of negativity'), 6); // skipped "all"
  assert.equal(advance(targets, 6, 'help me releases what isnt'), 11);
  assert.equal(advance(targets, 0, 'banana'), 0);
});

const aff = (over: Partial<Affirmation>): Affirmation => ({
  id: 1, title: 't', body: 'b', cadence: 'daily', days: [], position: 0, archived: false, updatedAt: '', ...over,
});

test('schedule', () => {
  const wed = new Date(2026, 8, 23); // Wednesday
  assert.equal(isDue(aff({}), wed), true);
  assert.equal(isDue(aff({ archived: true }), wed), false);
  assert.equal(isDue(aff({ cadence: 'weekly', days: [3] }), wed), true);
  assert.equal(isDue(aff({ cadence: 'weekly', days: [1, 5] }), wed), false);
  assert.equal(isDue(aff({ cadence: 'monthly', days: [31] }), new Date(2026, 8, 30)), true); // Sept has 30 days
  assert.equal(isDue(aff({ cadence: 'monthly', days: [31] }), new Date(2026, 8, 29)), false);
  assert.equal(describeSchedule({ cadence: 'monthly', days: [1, 22] }), 'Monthly · the 1st, 22nd');
});

test('streak counts back from today or yesterday', () => {
  const today = dayKey(new Date(2026, 8, 24));
  assert.equal(streak(new Set(['2026-09-24', '2026-09-23', '2026-09-21']), today), 2);
  assert.equal(streak(new Set(['2026-09-23', '2026-09-22']), today), 2);
  assert.equal(streak(new Set(['2026-09-20']), today), 0);
});

test('vocabulary keeps apostrophes for the recognizer', () => {
  const doc = parseDocument('> Release what isn’t mine.');
  assert.deepEqual(doc.vocabulary, ['release', 'what', "isn't", 'mine']);
  assert.deepEqual(doc.targets, ['release', 'what', 'isnt', 'mine']);
});

test('completion allows one missed final word after a pause', () => {
  const targets = ['i', 'am', 'calm', 'and', 'ready'];
  assert.equal(isComplete(targets, 5, false), true);
  assert.equal(isComplete(targets, 4, false), false);
  assert.equal(isComplete(targets, 4, true), true);
  assert.equal(isComplete(targets, 3, true), false);
  assert.equal(isComplete(['be', 'calm'], 1, true), false);
});

test('predictor runs ahead of the recognizer, then yields to it', () => {
  const p = new Predictor();
  assert.equal(p.at(0, 10), 0); // Nothing is lit before the first confirmed word.
  p.observe(2, 1000);
  assert.equal(p.at(1000, 10), 2);
  assert.equal(p.at(1400, 10), 3); // ~350ms later the next word is probably being said.
  assert.equal(p.at(2000, 10), 4); // ...but never more than two words ahead.
  assert.equal(p.at(2100, 10), 4);
  p.observe(5, 2200); // The recognizer is ahead of the guess: it wins.
  assert.equal(p.at(2200, 10), 5);
});

test('predictor never steps back when a smaller confirmation catches up', () => {
  const p = new Predictor();
  p.observe(1, 1000);
  assert.equal(p.at(1800, 10), 3);
  p.observe(2, 1850);
  assert.equal(p.at(1850, 10), 3);
});

test('predictor withdraws a guess nobody confirms, and waits for the reader to resume', () => {
  const p = new Predictor();
  p.observe(3, 1000);
  assert.equal(p.at(1800, 10), 5);
  assert.equal(p.at(2900, 10), 3); // Reader stopped: roll back to what was heard.
  assert.equal(p.at(9000, 10), 3); // And don't guess again until something is heard.
  p.observe(4, 9500);
  assert.equal(p.at(9500, 10), 4);
});

test('predictor never lights the final word on its own', () => {
  const p = new Predictor();
  p.observe(3, 1000);
  assert.equal(p.at(5000, 5), 4);
});

test('predictor adapts to a faster reader', () => {
  const p = new Predictor();
  for (let i = 1; i <= 8; i++) p.observe(i, 1000 + i * 200);
  p.observe(8, 2600);
  const base = p.at(2600, 20);
  assert.equal(p.at(2600 + 220, 20), base + 1); // Well under the 350ms default.
});
