'use strict';
// The guide window's render reads the list of guides (Guides.List) only for the page with no guide on it
// ("No guide chosen" or "No guides"), not for every render of a guide's steps (a price update, a quest, a step).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const SETUP = `
w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 48, 42)
Polestar.RegisterPack({ addon = "Polestar_Test", id = "test", format = 1, title = "Test", author = "Test", version = "1", license = "MIT" })
Polestar.Set("behavior.suggestFrom", "test")
Polestar.RegisterGuide({
	id = "test/probe", pack = "test", title = "Probe", minLevel = 1, maxLevel = 20,
	steps = { { goals = { { t = "accept", quest = 7, title = "Kobold Camp Cleanup", npc = 197, npcName = "Marshal McBride" } } } },
})
stub.login()
stub.fire("QUEST_LOG_UPDATE"); stub.advance(0.6)
Polestar.Set("ui.shown", true)
local GF, G, E = Polestar.UI.GuideFrame, Polestar.Guides, Polestar.Engine
E.OpenTab("test/probe", true)
stub.advance(1)
lists = 0
local list = G.List
G.List = function(...) lists = lists + 1 return list(...) end
`;

const run = (script) => runAddon({ stubs: ['stub_world.lua'], addons: ['Polestar'], script: `${SETUP}\n${script}` }).emitted[0];

test('rendering a guide\'s steps does not read the guide list', () => {
	const out = run(`
lists = 0
for _ = 1, 5 do GF.Render() end
emit({ lists = lists, state = GF.State(), guide = E.GetGuide() ~= nil })`);
	assert.equal(out.guide, true, 'a guide is open');
	assert.equal(out.state, 'steps');
	assert.equal(out.lists, 0);
});

test('the page with no guide still reads it: guides to choose from, or none', () => {
	const out = run(`
E.CloseTab(1, true)
stub.advance(1)
lists = 0
GF.Render()
local r = { lists = lists, state = GF.State(), guide = E.GetGuide() ~= nil }
emit(r)`);
	assert.equal(out.guide, false, 'no guide open');
	assert.ok(out.lists >= 1, 'the list is read');
	assert.equal(out.state, 'noguide', 'there are guides to choose: the page says so');
});
