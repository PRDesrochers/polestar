'use strict';
// WHILE_HERE_MOVED changes one row's distance text. The panel lays itself out again only when that text's width
// changed (the layout reads the distance only through its width); a layout or a skin that hooks the panel
// (guideHere), a copy of the window with a layout of its own, or rows written anew take the whole path as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const SETUP = (hook) => `
w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 48, 42)
Polestar.RegisterPack({ addon = "Polestar_Test", id = "test", format = 1, title = "Test", author = "Test", version = "1", license = "MIT" })
Polestar.Set("behavior.suggestFrom", "test")
Polestar.RegisterGuide({
	id = "test/probe", pack = "test", title = "Probe", minLevel = 1, maxLevel = 20,
	steps = {
		{ goals = { { t = "accept", quest = 7, title = "Kobold Camp Cleanup", npc = 197, npcName = "Marshal McBride" } } },
		{ goals = { { t = "turnin", quest = 7, title = "Kobold Camp Cleanup", npc = 197, npcName = "Marshal McBride" } } },
	},
})
stub.login()
stub.fire("QUEST_LOG_UPDATE"); stub.advance(0.6)
local T, GF = Polestar.Theme, Polestar.UI.GuideFrame
hooked = 0
${hook ? `assert(T.RegisterLayout("probe", { api = 2, name = "Probe", addon = "Polestar_Test", hooks = {
	guideHere = function() hooked = hooked + 1 end } }))
assert(T.SetLayout("probe"))` : ''}
Polestar.Set("ui.shown", true)
local E = Polestar.Engine
yards = 40
E.GetWhileHereList = function()
	return { { step = 2, index = 1, t = "loot", here = "work", text = "Collect Stolen Blasting Powder", status = "active",
		progress = { cur = 3, max = 16 }, map = 1429, x = 0.5, y = 0.5, yards = yards } }
end
Polestar.Fire("WHILE_HERE_CHANGED")
stub.advance(1)
GF.Layout(); stub.advance(1)
here = GF.here
row = here.Rows[1]
laid = 0
local layoutHere = GF.LayoutHere
GF.LayoutHere = function(...) laid = laid + 1 return layoutHere(...) end
function moved(y)
	yards = y
	laid = 0
	Polestar.Fire("WHILE_HERE_MOVED", y, 1)
	stub.advance(0.2)
	return laid
end
function shape() return { row.Text:GetWidth(), row.Sub:GetWidth(), row:GetHeight(), here:GetHeight(), row.Dist:GetText() } end
`;

const run = (script, hook) => runAddon({ stubs: ['stub_world.lua'], addons: ['Polestar'], script: `${SETUP(hook)}\n${script}` }).emitted[0];

test('a distance of the same width lays nothing out, a wider one lays the panel out, and the layout stays what a full layout gives', () => {
	const out = run(`
local r = { shown = here:IsShown() and row:IsShown() }
r.same = moved(35)
r.sameShape = shape()
r.wider = moved(400)
r.widerShape = shape()
r.again = moved(350)
r.narrower = moved(35)
GF.LayoutHere = layoutHere
local before = shape()
GF.Layout(); stub.advance(0.5)
r.full = shape()
r.final = before
emit(r)`);
	assert.equal(out.shown, true, 'the row shows');
	assert.equal(out.same, 0, 'two digits to two digits: no layout');
	assert.ok(out.wider >= 1, 'three digits: the panel lays out');
	assert.equal(out.again, 0, 'three digits to three digits: no layout');
	assert.ok(out.narrower >= 1, 'back to two digits: the panel lays out');
	assert.deepEqual(out.final, out.full, 'the panel stands as a full layout of the window leaves it');
	assert.notEqual(out.widerShape[0], out.sameShape[0], 'the wider distance narrowed the text');
});

test('rows written anew are laid out before a same-width distance is skipped', () => {
	const out = run(`
local r = {}
yards = 35
Polestar.Fire("WHILE_HERE_CHANGED"); stub.advance(0.2)
r.afterFill = moved(30)
Polestar.Fire("WHILE_HERE_CHANGED"); stub.advance(0.2)
r.again = moved(25)
emit(r)`);
	assert.equal(out.afterFill, 0, 'the fill laid the panel out; the same width after it lays nothing out');
	assert.equal(out.again, 0);
});

test('a layout that hooks the panel hears every move, as before', () => {
	const out = run(`
local r = {}
hooked = 0
r.laid = moved(35)
r.hooked = hooked
emit(r)`, true);
	assert.ok(out.laid >= 1, 'the panel lays out');
	assert.ok(out.hooked >= 1, 'and the hook hears of it');
});

test('compact mode uses the measured width and keeps the fold live', () => {
	const out = run(`
Polestar.Set("ui.minimal", false)
Polestar.Set("ui.compact", true)
stub.advance(1)
GF.Layout()
local same = moved(35)
here.psFolded = true
local folded = moved(30)
local hidden = not row:IsShown()
here.psFolded = nil
local opened = moved(25)
emit({ same = same, folded = folded, hidden = hidden, opened = opened, shown = row:IsShown() })`);
	assert.equal(out.same, 0);
	assert.ok(out.folded > 0 && out.hidden);
	assert.ok(out.opened > 0 && out.shown);
});

test('a change to the close button width leaves the same space as a full layout', () => {
	const out = run(`
row.Close:SetWidth(row.Close:GetWidth() + 8)
moved(35)
local before = shape()
GF.LayoutHere(GF.here.Body:GetWidth())
emit({ before = before, full = shape() })`);
	assert.deepEqual(out.before, out.full);
});

test('a pill hook still dresses the panel on every super compact move', () => {
	const out = run(`
Polestar.Set("ui.minimal", true)
local calls = 0
assert(T.RegisterSkin("pills", { base = "polestar", api = 2, name = "Pills", addon = "Polestar_Test", hooks = {
	guidePill = function(f) if f == here then calls = calls + 1 end end } }))
Polestar.Set("ui.skin", "pills")
stub.advance(1)
GF.Layout()
calls = 0
local count = moved(35)
emit({ count = count, calls = calls })`);
	assert.ok(out.count > 0 && out.calls > 0, JSON.stringify(out));
});

test('a group button leaves room on distance updates and only a changed width needs layout', () => {
	const out = run(`
local original = E.GetWhileHereList
E.GetWhileHereList = function()
	local list = original()
	list[1].quest = 7
	return list
end
Polestar.GroupFinder.SuggestionWanted = function() return true end
Polestar.Fire("WHILE_HERE_CHANGED")
stub.advance(0.5)
local button = row.psFinder
assert(button:IsShown())
local same = moved(35)
local width = row.Text:GetWidth()
button:SetWidth(button:GetWidth() + 8)
local resized = moved(30)
local after = shape()
GF.LayoutHere(here.Body:GetWidth())
emit({ same = same, resized = resized, width = width, after = after, full = shape(), again = moved(25) })`);
	assert.equal(out.same, 0);
	assert.ok(out.resized > 0);
	assert.equal(out.after[0], out.width - 8);
	assert.deepEqual(out.after, out.full);
	assert.equal(out.again, 0);
});
