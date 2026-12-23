'use strict';
// Compiler coverage for spendable currency and current PvP-rank goals and predicates.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { guideText, compile, plain } = require('./helpers/dsl');
const { parseWhen } = require('../tools/lib/dsl/when');
const { emitGuides } = require('../tools/lib/dsl/emit');
const { formatFor, NEEDS } = require('../tools/lib/pack/format');

const emit = (r) => emitGuides(r.guides.map((guide) => ({ guide, source: null })), false);

test('currency and PvP-rank conditions parse numeric thresholds and reject negation or invalid bounds', () => {
	assert.deepEqual(parseWhen('currency 1792 >= 7000').value, { k: 'currency', currency: 1792, op: '>=', n: 7000 });
	assert.deepEqual(parseWhen('pvprank<4').value, { k: 'pvprank', op: '<', n: 4 });
	for (const bad of ['currency 0 >= 1', 'currency 1792 >= nope', '!currency 1792 >= 1', 'pvprank 15', 'pvprank>=15', '!pvprank>=2']) {
		assert.ok(parseWhen(bad).error, bad);
	}
});

test('currency and PvP-rank goals compile with their IDs, live labels, and item-finality link', () => {
	const r = compile(guideText([
		'step Afford the item',
		'  label start',
		'  currency 1792 7000 "Honor Points" for item 123',
		'  pvprank 4',
		'  when party 3',
		'  when currency 1792 >= 7000',
		'  when pvprank>=4',
		'  skipto end when pvprank>=5',
		'  task "Continue"',
		'step End',
		'  label end',
		'  loop start reset',
		'  task "Done"',
	]));
	assert.deepEqual(r.errors, [], r.text);
	const guide = plain(r.guides[0]);
	assert.deepEqual(guide.steps[0].goals.slice(0, 2), [
		{ t: 'currency', currency: 1792, amount: 7000, currencyName: 'Honor Points', forItem: 123 },
		{ t: 'pvprank', pvpRank: 4 },
	]);
	assert.deepEqual(guide.steps[0].when, [
		{ k: 'party', n: 3 },
		{ k: 'currency', currency: 1792, op: '>=', n: 7000 },
		{ k: 'pvprank', op: '>=', n: 4 },
	]);
	assert.deepEqual(guide.steps[1].loop, { to: 'start', mode: 'reset' });
	assert.equal(formatFor(r.guides), 14);
	assert.equal(NEEDS[14], '0.5.2');
	const out = emit(r);
	assert.ok(out.includes('{ t = "currency", currency = 1792, amount = 7000, currencyName = "Honor Points", forItem = 123 },\n'), out);
	assert.ok(out.includes('{ t = "pvprank", pvpRank = 4 },\n'), out);
	assert.ok(out.includes('{ k = "currency", op = ">=", n = 7000, currency = 1792 }'), out);
});

test('malformed currency and rank goals are errors', () => {
	for (const line of ['currency 0 1 "Honor"', 'currency 1792 0 "Honor"', 'currency 1792 1 Honor', 'currency 1792 1 "Honor" for item 0', 'currency 1792 1 "Honor" for item 4294967296', 'pvprank 15']) {
		assert.ok(compile(guideText(['step One', `  ${line}`])).errors.length, line);
	}
});

test('the planner preserves currency and PvP-rank goals', () => {
	const { formatGoal, parseGoalLine } = require('../tools/lib/planner/goalfmt');
	for (const line of ['currency 1792 7000 "Honor Points" for item 123', 'pvprank 4']) {
		const parsed = parseGoalLine(line);
		assert.deepEqual(parsed.errors, [], line);
		assert.equal(formatGoal(parsed.goal), line);
	}
});

test('only packs using the new goals or predicates need format 14', () => {
	const step = { goals: [{ t: 'task', text: 'Start' }] };
	assert.equal(formatFor([{ steps: [step] }]), 5);
	for (const goal of [{ t: 'currency', currency: 1792, amount: 1, currencyName: 'Honor Points' }, { t: 'pvprank', pvpRank: 4 }]) {
		assert.equal(formatFor([{ steps: [{ goals: [goal] }] }]), 14);
	}
	for (const text of ['currency 1792 <= 0', 'pvprank>0']) {
		const when = parseWhen(text).value;
		assert.equal(formatFor([{ steps: [{ ...step, when: [when] }] }]), 14);
		assert.equal(formatFor([{ steps: [{ ...step, skipto: [{ to: 'end', when }] }] }]), 14);
		assert.equal(formatFor([{ steps: [step], nextWhen: { 't/end': [when] } }]), 14);
	}
});
