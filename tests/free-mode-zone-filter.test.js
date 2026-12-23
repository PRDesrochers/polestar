'use strict';
// Free mode filters the character’s quest log before ordering it (#5535).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runAddon } = require('./helpers/lua');
const { writeCodexPack } = require('./helpers/codex');

const codex = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'codex', 'free-mode.json'), 'utf8'));
const pack = writeCodexPack(codex);
after(() => pack.cleanup());

const maps = Object.entries(codex.frames)
	.map(([id, f]) => `w.addMap(${id}, { name = ${JSON.stringify(codex.zones[id].name)}, c = ${f.c}, left = ${f.left}, right = ${f.right}, top = ${f.top}, bottom = ${f.bottom} })`)
	.join('\n');

function run(script, full = false, saved) {
	return runAddon({
		stubs: ['stub_world.lua'],
		before: `${pack.stubLua}
local w = stub.world
${maps}
w.level, w.race, w.raceName, w.faction = 20, "Human", "Human", "Alliance"
w.class, w.className = "WARRIOR", "Warrior"
w.moveTo(9001, 50, 50)`,
		addons: full ? ['Polestar'] : [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Lookup/Lookup.xml'] }],
		saved: saved ? { Polestar: saved } : undefined,
		login: true,
		script: `local F, w = Polestar.Free, stub.world

assert(F.Load())
w.accept(7001, { { text = "Ridge Gnoll slain: 0/5", required = 5 } }, "Gnoll Trouble")
w.accept(7102)
stub.advance(1)
local function route()
	local ids = {}
	for i, r in ipairs(F.Route()) do ids[i] = r.quest end
	return ids
end
${script}`,
	}).emitted;
}

test('the preview changes immediately, including when reset before activation', () => {
	const [all, here, picked, back] = run(`
emit(#F.Route())
F.Command("zone here")
emit(route())
F.Command("zone Merrow Fields")
emit(route())
F.Command("zone all")
emit(#F.Route())`);
	assert.deepEqual([all, here, picked, back], [2, [7001], [7102], 2]);
});

test('the current zone follows parent maps, even without coordinates, and refreshes the plan', () => {
	const [cave, city, saved] = run(`
w.addMap(9010, { name = "Cave", mapType = 5, parent = 9001 })
w.moveTo(9010, 40, 50)
F.SetZoneFilter("current")
assert(F.Start())
stub.advance(1)
emit({ route(), F.ZoneFilterLabel() })
Polestar.Compat.GetPlayerMapPosition = function() return nil end
w.moveTo(9002, 0, 0)
stub.fire("ZONE_CHANGED_NEW_AREA")
stub.advance(1)
emit(route())
w.moveTo(9001, 0, 0)
stub.fire("ZONE_CHANGED_NEW_AREA")
stub.advance(1)
emit({ route(), PolestarCharDB.free.zoneFilter })`);
	assert.deepEqual(cave, [[7001], "Current zone (Hale's Reach)"]);
	assert.deepEqual(city, [7102]);
	assert.deepEqual(saved, [[7001], 'current']);
});

test('no map in an instance or a secret map never opens the filter to every zone', () => {
	const [instance, secret, restored] = run(`
F.SetZoneFilter("current")
w.inInstance = true
emit(#F.Route())
w.inInstance = false
local secret = {}
issecretvalue = function(v) return rawequal(v, secret) end
C_Map.GetBestMapForUnit = function() return secret end
emit(#F.Route())
F.SetZoneFilter(9002)
emit(route())`);
	assert.deepEqual([instance, secret, restored], [0, 0, [7102]]);
});

test('a filtered empty route cannot send the arrow to a zone hint', () => {
	const [hint, note] = run(`
F.SetZoneFilter(9002)
w.moveTo(9001, 10, 90)
F.LeaveOut(7102, true)
assert(F.Start())
stub.advance(3)
local steps, info = F.Steps()
emit(info.hint or false)
emit(steps[1].goals[1].text or "")`);
	assert.equal(hint, false);
	assert.match(note, /Merrow Fields/);
});

test('a zone with no known name can still be selected and cleared', () => {
	const [zones, label] = run(`
Polestar.Compat.MapName = function() return nil end
emit(#F.Zones())
F.SetZoneFilter(9002)
emit(F.ZoneFilterLabel())`);
	assert.equal(zones, 2);
	assert.match(label, /9002/);
});

test('a bare zone order or an ambiguous name cannot silently change the filter', () => {
	const [bare, partial] = run(`
F.SetZoneFilter("current")
local printed = false
Polestar.Print = function() printed = true end
F.Command("zone")
emit({ F.ZoneFilter(), printed })
F.Command("zone e")
emit(F.ZoneFilter())`);
	assert.deepEqual([bare, partial], [['current', false], 'current']);
});

test('the menu and filter command stay out of Lite mode after the folder loads', () => {
	const [count, choice] = run(`
Polestar.LiteMode = function() return true end
emit(#F.MenuItems())
F.Command("zone here")
emit(F.ZoneFilter())`);
	assert.deepEqual([count, choice], [0, 'all']);
});

test('all orders honour the filter, keeping pins and left-out quests across a reset', () => {
	const result = run(`
assert(F.Start())
F.Pin(7102, true)
F.SetZoneFilter(9001)
for _, pick in ipairs(F.ORDERS) do
	F.SetPick(pick)
	stub.advance(1)
	emit(route())
end
F.LeaveOut(7001, true)
emit(#F.Route())
F.MenuItems()[3].onClick()
stub.advance(1)
emit({ F.Pinned(), route(), F.ZoneFilter() })`);
	assert.deepEqual(result, [[7001], [7001], [7001], 0, [7102, [7102], 'all']]);
});

function page(script) {
	const preview = require('../tools/commands/preview');
	const panel = preview.SCENES.find((s) => s.file === 'free-mode.svg').panels[2];
	try {
		const dump = preview.dumpPanel({ ...panel, script: panel.script + `
local F = Polestar.Free
local P = F.Page
local function count()
	for _, b in ipairs(PolestarPicker.navButtons) do
		if b:IsShown() and b.psKey == "quests" then return tonumber(b.Count:GetText()) end
	end
end
` + script }, preview.metricsLua(preview.loadFonts()));
		return dump.objects.filter((o) => o.shown && o.text).map((o) => o.text);
	} finally {
		preview.cleanupPacks();
	}
}

test('the filter menu scrolls a long list and updates the sidebar count', () => {
	page(`
local show = Polestar.Widgets.ShowMenu
local menu
Polestar.Widgets.ShowMenu = function(...) menu = show(...) end
P.parts.ZoneFilter:Click()
assert(menu.psOpts.current and not menu.psOpts.short)
menu.psItems[5].onClick()
stub.advance(1)
assert(F.ZoneFilter() == 9002 and P.Shown().count == 1 and count() == 1)
`);
});

test('the visible preview follows zone changes and explains an empty filter', () => {
	const labels = page(`
local map = 9001
K.GetPlayerMapPosition = function() return map, 50, 50 end
K.GetUnitZone = function() return map end
F.SetZoneFilter("current")
map = 9002
stub.fire("ZONE_CHANGED_NEW_AREA")
stub.advance(1)
assert(P.Shown().count == 1 and count() == 1)
F.LeaveOut(7101, true)
stub.advance(1)
assert(P.Shown().empty)
`);
	assert.ok(labels.some((s) => /Merrow Fields/.test(s) && /zone filter/.test(s)));
});

test('the guide window explains why the filtered log is empty', () => {
	const [note] = run(`
F.SetZoneFilter(9002)
F.LeaveOut(7102, true)
assert(F.Start())
stub.advance(1)
local GF = Polestar.UI.GuideFrame
GF.Refill()
assert(GF.parts.empty:IsShown())
emit(GF.parts.empty.Text:GetText())`, true);
	assert.match(note, /Merrow Fields/);
});

test('level cap reward scoring only evaluates quests in the chosen zone', () => {
	const [scored] = run(`
w.level = 60
assert(Polestar.Codex.Load())
local quest = Polestar.Codex.Quest
Polestar.Codex.Quest = function(q)
	local rec = quest(q)
	if rec and (q == 7001 or q == 7102) then rec.choices = { q } end
	return rec
end
local seen = {}
Polestar.Gear = { IsUpgrade = function(link) seen[#seen + 1] = link return true end, SellPrice = function() return 0 end }
F.SetZoneFilter(9001)
F.Steps()
emit(seen)`);
	assert.deepEqual(scored, ['item:7001']);
});

test('a saved zone survives a restored tab, travel in combat and a skipped quest', () => {
	const [restored, moved, cleared] = run(`
emit({ F.IsOn(), F.ZoneFilter(), route() })
stub.inCombat = true
w.moveTo(9002, 50, 50)
stub.fire("ZONE_CHANGED_NEW_AREA")
stub.advance(1)
emit(route())
stub.inCombat = false
Polestar.Engine.Skip()
stub.advance(1)
F.SetZoneFilter(9002)
stub.advance(1)
F.SetZoneFilter("all")
stub.advance(1)
emit({ route(), PolestarCharDB.free.skip[7001], PolestarCharDB.free.zoneFilter or false })`, false,
		'PolestarCharDB = { tabs = { "lookup/free/log" }, activeTab = 1, guide = "lookup/free/log", free = { zoneFilter = 9001 } }');
	assert.deepEqual(restored, [true, 9001, [7001]]);
	assert.deepEqual(moved, [7001]);
	assert.deepEqual(cleared, [[7102], true, false]);
});

test('the zone command does not load Free mode in combat', () => {
	const [blocked, loaded] = runAddon({
		stubs: ['stub_world.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Lookup/Lookup.xml'] }],
		login: true,
		script: `
stub.inCombat = true
Polestar.RunCommand("free zone here")
emit(not Polestar.Free.Build)
stub.inCombat = false
Polestar.RunCommand("free zone here")
emit(Polestar.Free.ZoneFilter())`,
	}).emitted;
	assert.deepEqual([blocked, loaded], [true, 'current']);
});

test('the zone command leaves the Free mode folder unloaded in Lite mode', () => {
	const [unloaded] = runAddon({
		stubs: ['stub_world.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Lookup/Lookup.xml'] }],
		login: true,
		script: `
Polestar.LiteMode = function() return true end
Polestar.RunCommand("free zone here")
emit(not Polestar.Free.Build)`,
	}).emitted;
	assert.equal(unloaded, true);
});
