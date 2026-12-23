'use strict';
// Format-14 import strings must retain the currency and current PvP-rank
// fields that the addon reader validates.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const { importString } = require('../tools/lib/pack/importstring');

test('format-14 import strings preserve party, currency and PvP-rank conditions together with both goals', () => {
	const when = [{ k: 'party', n: 3 }, { k: 'currency', currency: 1792, op: '>=', n: 0 }, { k: 'pvprank', op: '<', n: 4 }];
	const guide = {
		id: 'ashergarland/pvp-import-test',
		title: 'PvP import test',
		steps: [{
			title: 'Track progression',
			when,
			goals: [
				{ t: 'currency', currency: 1792, amount: 7000, currencyName: 'Honor Points', forItem: 123 },
				{ t: 'pvprank', pvpRank: 4 },
			],
		}],
	};
	const { text, error } = importString(guide, { manifest: { id: 'ashergarland', license: 'CC0-1.0' } });
	assert.ok(text, error);
	const { emitted } = runAddon({
		stubs: ['stub_world.lua', 'stub_encoding.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml'] }],
		script: `local entry, reason = Polestar.Import.Decode(${JSON.stringify(text)})
			local goals = entry and entry.guide.steps[1].goals
			emit({
				ok = entry ~= nil, reason = reason, format = entry and entry.format,
				when = entry and entry.guide.steps[1].when, currency = goals and goals[1], rank = goals and goals[2],
			})`,
	});
	const [result] = emitted;
	assert.equal(result.ok, true, result.reason);
	assert.equal(result.format, 14);
	assert.deepEqual(result.when, when);
	assert.deepEqual(result.currency, {
		t: 'currency', currency: 1792, amount: 7000, currencyName: 'Honor Points', forItem: 123,
	});
	assert.deepEqual(result.rank, { t: 'pvprank', pvpRank: 4 });
});
