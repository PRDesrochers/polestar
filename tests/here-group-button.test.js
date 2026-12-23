'use strict';
// A While you're here row whose quest wants a group gets the group finder's button, as a step goal's row does
// (UI/GuideFrameHere.lua GF.HereFinder, Quests/GroupFinder.lua GroupFinder.SuggestionWanted; #6839). Found in game:
// quest 3372, "Collect Mysterious Artifact from Twilight Artifact" among the Slag Pit's elites, had no way to the
// finder from its row.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');
const { writeCodexPack } = require('./helpers/codex');

const stubs = ['stub_world.lua', 'stub_party.lua', 'stub_groupfinder.lua'];
// A later group objective 60 yards away, with another quest on the live step.
const HERE = `
local w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 48, 50)
w.onQuest(33, { { text = "Young Wolf slain: 0/8", type = "monster", required = 8, fulfilled = 0 } }, "Wolves")
w.onQuest(7, { { text = "Kobold Vermin slain: 0/10", type = "monster", required = 10, fulfilled = 0 } }, "Kobold Camp Cleanup")
Polestar.RegisterPack({ addon = "Polestar_Test", id = "test", format = 1, title = "Test", author = "Test", version = "1", license = "MIT" })
Polestar.Set("behavior.suggestFrom", "test")
assert(Polestar.RegisterGuide({ id = "test/here", pack = "test", title = "Elwynn Forest 1-10", minLevel = 1, maxLevel = 10,
 steps = {
  { goals = { { t = "kill", target = "Young Wolf", npc = 299, count = 8, quest = 33, oi = 1, map = 1429, x = 60, y = 60 } } },
  { goals = { { t = "kill", quest = 7, oi = 1, npc = 6, target = "Kobold Vermin", count = 10, map = 1429, x = 50, y = 50, group = { kind = "group" } } } },
 } }))
stub.login()
stub.fire("QUEST_LOG_UPDATE"); stub.advance(0.6)
Polestar.Set("ui.shown", true)
local E, GF, G = Polestar.Engine, Polestar.UI.GuideFrame, Polestar.GroupFinder
assert(E.OpenTab("test/here", true))
for _ = 1, 4 do stub.advance(0.6) end
GF.Layout(); GF.Render(); GF.Layout(); stub.advance(1)
local r = GF.here.Rows[1]
local function shown() return r and r.psFinder and r.psFinder:IsVisible() or false end
`;

test('a levelling suggestion follows the finder switch, aims on row click and searches only on button click', () => {
	const out = runAddon({ stubs, addons: ['Polestar'], script: `${HERE}
local before = shown()
assert(before, "missing button for a guide group objective")
Polestar.Set("groupFinder.enabled", false)
local off = shown()
Polestar.Set("groupFinder.enabled", true)
local on = shown()
Polestar.Set("groupFinder.openNear", true)
stub.mouseClick(r, nil, "LeftButton")
stub.advance(0.5)
local aimed = E.AimedWhileHere()
local near = G.Private.Nearby.Check()
local sent = G.Private.Session.Active()
G.Hide()
stub.mouseClick(r.psFinder, nil, "LeftButton")
stub.advance(0.5)
emit({ before, off, on, aimed.quest, near, sent and true or false, G.Private.searchOnly, G.Private.UI.IsShown() })` }).emitted[0];
	assert.deepEqual(out, [true, false, true, 7, true, false, 7, true]);
});

const row = (wanted) => runAddon({ stubs, addons: ['Polestar'], script: `${HERE}
local G = Polestar.GroupFinder
local asked, found = {}, {}
G.SuggestionWanted = function(q, goal) asked[#asked + 1] = { q = q, goal = goal ~= nil } return ${wanted} end
G.FindFor = function(q) found[#found + 1] = q end
GF.HereChanged(); GF.Layout(); stub.advance(0.5)
local r = GF.here.Rows[1]
local b = r.psFinder
local shown = b and b:IsShown() or false
if shown then stub.mouseClick(b, nil, "LeftButton") end
local right = shown and r.Dist:GetRight() and b:GetLeft() and r.Dist:GetRight() <= b:GetLeft() + 0.5
emit({ shown = shown, found = found, asked = asked[#asked], distLeftOfIt = shown and right or nil })` }).emitted[0];

test('a suggestion whose quest wants a group shows the button; a click opens the finder for that quest', () => {
	const out = row('true');
	assert.equal(out.shown, true);
	assert.deepEqual(out.found, [7], 'Find a group for its quest');
	assert.deepEqual(out.asked, { q: 7, goal: true }, 'asked with the quest and its goal');
	assert.equal(out.distLeftOfIt, true, 'the distance stands left of the button, not under it');
});

test('a suggestion whose quest wants no group shows none', () => {
	assert.equal(row('false').shown, false);
});

// When the button is wanted (the quest in the log, open, wanting a group; the switches on).
const SETUP = `
w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 48.5, 42.5)
w.accept(7, { { text = "Mysterious Artifact: 0/1", required = 1 } }, "The Slag Pit")
stub.advance(1)
G = Polestar.GroupFinder
Polestar.Codex.IsLoaded = function() return true end
Polestar.Codex.Quest = function(id) return id == 7 and { kind = KIND } or nil end
`;
const wanted = (kind, extra) => runAddon({
	stubs: ['stub_world.lua', 'stub_party.lua', 'stub_groupfinder.lua'], addons: ['Polestar'], login: true,
	script: `KIND = ${kind ? `"${kind}"` : 'nil'}
${SETUP}
${extra || ''}
emit(G.SuggestionWanted(7, { t = "collect", quest = 7, from = "Twilight Artifact", fromKind = "object" }) and true or false)`,
}).emitted[0];

test('the button is wanted for a quest the Codex marks group-elite, dungeon or raid, and not for a solo one', () => {
	assert.equal(wanted('group-elite'), true);
	assert.equal(wanted('dungeon'), true);
	assert.equal(wanted(null), false);
});

test('no button with the finder off or for a quest not in the log; the opening-near switch does not hide it', () => {
	assert.equal(wanted('group-elite', 'Polestar.Set("groupFinder.enabled", false)'), false);
	assert.equal(wanted('group-elite', 'Polestar.Set("groupFinder.pickedSuggestion", false)'), true);
	assert.equal(runAddon({
		stubs: ['stub_world.lua', 'stub_party.lua', 'stub_groupfinder.lua'], addons: ['Polestar'], login: true,
		script: `KIND = "group-elite"\n${SETUP}\nemit(G.SuggestionWanted(8, nil) and true or false)`,
	}).emitted[0], false);
});

test('painting ordinary suggestions leaves an unloaded Codex alone', () => {
	assert.equal(wanted(null, `
Polestar.Codex.IsLoaded = function() return false end
Polestar.Codex.Quest = function() error("loaded quest data for an ordinary row") end
Polestar.Codex.Npc = function() error("loaded creature data for an ordinary row") end
G.SuggestionWanted(7, { t = "kill", npc = 123 })`), false);
});


test('Free mode shows the button for a drop from an elite while a different quest is pinned', () => {
	const codex = structuredClone(require('./fixtures/codex/free-mode.json'));
	codex.npcs[5012].elite = true;
	const pack = writeCodexPack(codex);
	try {
		const out = runAddon({
			stubs, addons: ['Polestar'], login: true,
			before: `${pack.stubLua}
local w = stub.world
w.addMap(9001, { name = "Test", c = 0, left = 1000, right = -1000, top = 1000, bottom = -1000 })
w.level = 20
w.moveTo(9001, 32, 50)
w.accept(7001, { { text = "Ridge Gnoll slain: 0/5", required = 5, type = "monster" } }, "Gnoll Trouble")
w.accept(7002, { { text = "Boar Tusk: 0/4", required = 4, type = "item" } }, "Boar Hunt")`,
			script: `
local E, F, GF = Polestar.Engine, Polestar.Free, Polestar.UI.GuideFrame
Polestar.Set("ui.shown", true)
Polestar.Set("free.group", "party")
stub.fire("QUEST_LOG_UPDATE")
stub.advance(1)
if not F.IsOn() then assert(F.Start()) end
F.Pin(7001, true)
stub.advance(4)
GF.Layout(); GF.Render(); GF.Layout(); stub.advance(1)
local r = GF.here.Rows[1]
local shown = r.psFinder and r.psFinder:IsVisible()
Polestar.Set("groupFinder.openNear", true)
stub.mouseClick(r, nil, "LeftButton")
stub.advance(0.5)
local ns = Polestar.GroupFinder.Private
emit({ E.GetStepView(E.GetStepIndex()).title, shown, ns.PickedSuggestionQuest(), ns.Nearby.Check() })`,
		}).emitted[0];
		assert.deepEqual(out, ['Gnoll Trouble', true, 7002, true]);
	} finally {
		pack.cleanup();
	}
});
