'use strict';
// The Disenchant tooltip line (QoL/Disenchant.lua DisenchantLine) looks at the item's kind and quality before it
// asks for the Enchanting rank, which can walk every skill line. The line must stay what it was for every item
// and skill: the test holds the old function and compares both, counting the skill lookups.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const FILES = { name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Theme/Theme.xml', 'QoL/QoL.xml'] };

function run(body) {
	return runAddon({
		stubs: ['stub_qol.lua'],
		addons: [FILES],
		login: true,
		script: `
local q, QoL, C = stub.qol, Polestar.QoL, Polestar.Compat
local ranks, lookups = {}, 0
C.GetSkillRank = function(line) lookups = lookups + 1; return ranks[line] end
-- Before the change: the skill first.
local function oldLine(itemID, link)
	if not (itemID and C and C.GetSkillRank and C.GetSkillRank(333)) then return nil end
	local classID = QoL.DisenchantKind(itemID)
	if not classID then return nil end
	local quality = C.GetItemQuality(itemID)
	if quality ~= 2 and quality ~= 3 then return nil end
	return QoL.DisenchantText(classID, quality, C.ItemLevel(link or itemID))
end
${body}`,
	}).emitted;
}

test('the line is the same for every kind, quality, level and skill; non-candidates ask no skill', () => {
	const [out] = run(`
local classes = { 0, 2, 4, 7, 12 }
local locs = { "", "INVTYPE_BODY", "INVTYPE_TABARD", "INVTYPE_CHEST", "INVTYPE_WEAPON" }
local levels = { 1, 5, 12, 25, 40, 60, 70, 99 }
local id, cases, same, lookupsNew, lookupsOld, lines = 1000, 0, 0, 0, 0, 0
local diff = {}
for _, haveSkill in ipairs({ false, true }) do
	ranks[333] = haveSkill and 150 or nil
	for _, class in ipairs(classes) do for _, loc in ipairs(locs) do for quality = 0, 5 do for _, level in ipairs(levels) do
		id = id + 1
		q.items[id] = { name = "I" .. id, quality = quality, classID = class, equipLoc = loc, level = level }
		lookups = 0
		local new = QoL.DisenchantLine(id)
		local n = lookups
		lookups = 0
		local old = oldLine(id)
		cases = cases + 1
		lookupsNew, lookupsOld = lookupsNew + n, lookupsOld + lookups
		if new == old then same = same + 1 else diff[#diff + 1] = id end
		if new then lines = lines + 1 end
	end end end end
end
-- An uncached item (no quality or level yet), a missing id, a link.
q.items[5] = { name = "U", quality = 2, classID = 4, level = 20, uncached = true }
ranks[333] = 100
local misc = { QoL.DisenchantLine(5) or false, oldLine(5) or false, QoL.DisenchantLine(nil) or false, QoL.DisenchantLine(1001, "|Hitem:1001|h[x]|h") or false, oldLine(1001, "|Hitem:1001|h[x]|h") or false }
emit({ cases = cases, same = same, diff = #diff, lines = lines, lookupsNew = lookupsNew, lookupsOld = lookupsOld, misc = misc })`);
	assert.equal(out.diff, 0);
	assert.equal(out.same, out.cases);
	assert.ok(out.lines > 50, 'enough cases give a line: ' + out.lines);
	assert.equal(out.misc[0], out.misc[1]);
	assert.equal(out.misc[3], out.misc[4]);
	// Old: one lookup per item. New: only for the green and blue weapons and armour.
	assert.equal(out.lookupsOld, out.cases);
	assert.ok(out.lookupsNew < out.lookupsOld / 3, JSON.stringify(out));
});

test('trade goods and white items never ask for the skill', () => {
	const [out] = run(`
q.items[1] = { name = "Linen", quality = 1, classID = 7 }
q.items[2] = { name = "Shirt", quality = 2, classID = 4, equipLoc = "INVTYPE_BODY" }
q.items[3] = { name = "Cloak", quality = 1, classID = 4, equipLoc = "INVTYPE_CLOAK" }
q.items[4] = { name = "Epic", quality = 4, classID = 4, equipLoc = "INVTYPE_CHEST", level = 40 }
q.items[5] = { name = "Green", quality = 2, classID = 4, equipLoc = "INVTYPE_CHEST", level = 40 }
ranks[333] = 50
local r = {}
for id = 1, 5 do lookups = 0; r[#r + 1] = { QoL.DisenchantLine(id) or false, lookups } end
ranks[333] = nil
lookups = 0
local none = QoL.DisenchantLine(5) or false
emit({ r = r, none = none, noneLookups = lookups })`);
	assert.deepEqual(out.r.map((x) => x[1]), [0, 0, 0, 0, 1]);
	assert.deepEqual(out.r.slice(0, 4).map((x) => x[0]), [false, false, false, false]);
	assert.match(out.r[4][0], /Disenchants into/);
	assert.equal(out.none, false);
	assert.equal(out.noneLookups, 1);
});

test('unreadable item details do not trigger a skill lookup or a tooltip line', () => {
	const [out] = run(`
q.items[77] = { name = "Green", quality = 2, classID = 4, equipLoc = "INVTYPE_CHEST", level = 40 }
ranks[333] = 50
local lines = {}
for _, hidden in ipairs({ 77, 4, 2 }) do
	issecretvalue = function(v) return v == hidden end
	lines[#lines + 1] = QoL.DisenchantLine(77) or false
end
emit({ lines, lookups })`);
	assert.deepEqual(out, [[false, false, false], 0]);
});
