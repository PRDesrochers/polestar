'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');
const { TEST_PACK, TEST_SOURCE } = require('./helpers/packs');

function history({ before = '', saved = '', category = 'Leveling', after = '', load = '', read = '' } = {}) {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: ['Polestar'],
		saved: { Polestar: saved },
		script: `
${TEST_PACK}
${TEST_SOURCE}
local w, E = stub.world, Polestar.Engine
local id = "test/history"
w.level = 22
w.complete({100})
local function goal(t, q)
	return { t = t, quest = q, title = "Quest " .. q }
end
local function step(t, q)
	return { title = t .. " " .. q, goals = { goal(t, q) } }
end
local steps = { step("accept", 100), step("accept", 101), step("accept", 102), step("turnin", 102), step("accept", 103) }
${before}
Polestar.RegisterGuide({ id = id, pack = "test", title = "History", category = "${category}", minLevel = 1, maxLevel = 60, steps = steps })
stub.login()
${load}
stub.fire("QUEST_LOG_UPDATE")
stub.advance(0.6)
if not E.GetGuide() then E.OpenTab(id) end
${after}
local list = E.SkippedEarlier()
local r = { count = #list, first = list[1] and list[1].quest, live = E.GetLiveStep() }
${read}
emit(r)`,
	}).emitted[0];
}

const progressed = 'w.complete({100, 102})';

test('a carried quest without objective progress does not pass an open accept', () => {
	assert.deepEqual(history({ before: 'w.onQuest(102, {{ required = 5, fulfilled = 0 }})' }), { count: 0, live: 2 });
	assert.deepEqual(history({ before: progressed }), { count: 1, first: 101, live: 5 });
});

test('restoring an active tab never adds skips, including when a previous list exists', () => {
	for (const extra of ['', 'earlier = { ["test/history"] = { [103] = "taken" } }']) {
		const saved = `PolestarCharDB = { schema = 1, tabs = { "test/history" }, activeTab = 1, ${extra} }`;
		assert.deepEqual(history({ before: progressed, saved }), { count: 0, live: 2 });
	}
});

test('reset everything brings back open accepts and a stale dismissal cannot reverse Take', () => {
	const read = `
r.took = E.TakeEarlier(101)
r.stale = E.DismissEarlier(101)
E.ResetProgress(true)
r.reset = #E.SkippedEarlier()
r.start = E.GetLiveStep()`;
	assert.deepEqual(history({ before: progressed, read }), { count: 1, first: 101, live: 5, took: true, stale: false, reset: 0, start: 2 });
});

test('non-leveling guides ignore even a saved list from a previous category', () => {
	const saved = 'PolestarCharDB = { schema = 1, earlier = { ["test/history"] = { [101] = true } } }';
	for (const category of ['Dungeon', 'Dungeons', 'Professions', 'Reputation', 'Lookup']) {
		assert.deepEqual(history({ category, before: progressed, saved }), { count: 0, live: 2 }, category);
	}
});

test('missing or restricted quest flags are unknown, never evidence for a skip', () => {
	for (const value of ['nil', 'function() return secret end']) {
		const before = `local secret = {}
issecretvalue = function(v) return v == secret end
C_QuestLog.IsQuestFlaggedCompleted = ${value}
C_QuestLog.IsOnQuest = ${value}`;
		const out = history({ before, read: 'r.done = Polestar.Compat.IsQuestCompleted(100); r.held = Polestar.Compat.IsOnQuest(100)' });
		assert.equal(out.done, false);
		assert.equal(out.held, false);
		assert.equal(out.count, 0);
	}
});

test('progress counts a later matching accept once, and ranks differences smaller than a tenth', () => {
	const before = `
steps[1].goals[1].optional = true
steps[6] = step("accept", 100)
for i = 7, 23 do steps[i] = step("accept", 100 + i) end
local other = {}
for i = 1, 20 do other[i] = step("accept", 200 + i) end
Polestar.RegisterGuide({ id = "test/other", pack = "test", title = "Other", minLevel = 1, maxLevel = 60, steps = other })`;
	const read = 'r.suggest = Polestar.Guides.Suggest(); r.share = E.ProgressOf(Polestar.Guides.Get(id))';
	const out = history({ before, read });
	assert.ok(Math.abs(out.share - 1 / 21) < 1e-12);
	assert.equal(out.suggest, 'test/history');
});

test('placement waits for readable flags and does not infer a skip in combat', () => {
	const before = `${progressed}
local flag = C_QuestLog.IsQuestFlaggedCompleted
C_QuestLog.IsQuestFlaggedCompleted = nil`;
	assert.deepEqual(history({ before, load: 'C_QuestLog.IsQuestFlaggedCompleted = flag' }), { count: 1, first: 101, live: 5 });
	assert.equal(history({ before: progressed + '\nInCombatLockdown = function() return true end' }).count, 0);
});

test('a saved answer survives a partial reset', () => {
	const saved = 'PolestarCharDB = { schema = 1, earlier = { ["test/history"] = { [101] = "taken" } } }';
	assert.deepEqual(history({ before: progressed, saved, after: 'E.ResetProgress()' }), { count: 0, live: 2 });
});

test('the guide window shows a cross for Dismiss, and Take returns the quest to the route', () => {
	for (const dismiss of [false, true]) {
		const read = `
Polestar.Set("ui.shown", true)
stub.advance(0.5)
local function row(key)
	for _, f in ipairs(stub.frames) do
		if f.psKey == key and f:IsVisible() then return f end
	end
	error("missing " .. key)
end
local header = row("earlier")
header:GetScript("OnClick")(header, "LeftButton")
stub.advance(0.5)
local item = row("earlier1")
r.cross = item.Icon:GetTexture() == Polestar.Theme.Media("cross") and item.Close:IsVisible()
local button = ${dismiss} and item.Close or item
button:GetScript("OnClick")(button, "LeftButton")
stub.advance(0.5)
r.answer = PolestarCharDB.earlier[id][101]
r.list = #E.SkippedEarlier()
r.at = E.GetLiveStep()
r.visible = header:IsVisible() and header.psKey == "earlier"`;
		const out = history({ before: progressed, read });
		assert.equal(out.cross, true);
		assert.equal(out.answer, dismiss ? 'dismissed' : 'taken');
		assert.equal(out.at, dismiss ? 5 : 2);
		assert.equal(out.list, 0);
		assert.equal(out.visible, false);
	}
});

test('a saved quest that has closed is no longer offered, and a damaged list is ignored', () => {
	const saved = 'PolestarCharDB = { schema = 1, tabs = { "test/history" }, earlier = { ["test/history"] = { [101] = true } } }';
	assert.equal(history({ saved, before: 'steps[2].goals[1].closedBy = {100}' }).count, 0);
	assert.equal(history({ saved: saved.replace('{ [101] = true }', 'true') }).count, 0);
});

test('a full log cannot pass an accept whose completion flag is still unavailable', () => {
	const before = `for q = 200, 219 do w.onQuest(q, {}) end
w.complete({102})
local flag = C_QuestLog.IsQuestFlaggedCompleted
C_QuestLog.IsQuestFlaggedCompleted = function(q) if q ~= 101 then return flag(q) end end`;
	assert.deepEqual(history({ before }), { count: 0, live: 2 });
});

test('changing Skip grey quests in a second tab keeps the first tab’s earlier quests out', () => {
	const before = `${progressed}
Polestar.RegisterGuide({ id = "test/other", pack = "test", title = "Other", category = "Lookup", steps = { step("accept", 104) } })`;
	const after = `
Polestar.Set("behavior.skipGrey", true)
E.OpenTab("test/other")
assert(E.GetGuide().id == "test/other")
Polestar.Set("behavior.skipGrey", false)
stub.advance(0.6)
E.SelectTab(1)
stub.advance(0.6)`;
	assert.deepEqual(history({ before, after }), { count: 1, first: 101, live: 5 });
});

test('level 60 stays without a tab until the player chooses a guide', () => {
	const load = 'assert(not Polestar.Engine.GetGuide())';
	assert.deepEqual(history({ before: progressed + '\nw.level = 60', load }), { count: 1, first: 101, live: 5 });
});
