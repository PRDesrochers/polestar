'use strict';
// A place the data puts on a continent's own map (no zone map of its own: Maraudon's outer caves, Techbot outside
// Gnomeregan, the Deadmines' outer mine) is named for the window by UI.PlaceName: never "Kalimdor". Near the open
// dungeon guide's way in it is "<dungeon>, outside the instance", with no continent coordinates in its Location line;
// a zone's place keeps its zone's name and coordinates.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon, ADDONS } = require('./helpers/lua');

test('a place on the continent map near a dungeon\'s way in is named by the dungeon, a zone\'s place by its zone', () => {
	const [out] = runAddon({ stubs: ['stub_world.lua'], addons: ['Polestar'], login: true, script: `
local w = stub.world
w.addMap(1443, { name = "Desolace", c = 1, left = 1000, right = -1000, top = 1000, bottom = -1000 })
w.addMap(1414, { name = "Kalimdor", c = 1, left = 10000, right = -10000, top = 10000, bottom = -10000 })
local C, UI = Polestar.Compat, Polestar.UI
C.IsWideMap = function(map) return map == 1414 end
-- Desolace 29, 62 (the way in) and Kalimdor 38.3, 57.3 (the outer caves) 100 yards apart; Kalimdor 60, 20 far away.
C.MapToWorld = function(map, x, y)
	if map == 1443 then return 1, 0, 0 end
	if x == 38.3 then return 1, 60, 80 end
	return 1, 5000, 5000
end
Polestar.Dungeons.Get = function(key) return key == "maraudon" and { name = "Maraudon", entrance = { map = 1443, x = 29, y = 62 } } or nil end
Polestar.Engine.GetGuide = function() return { dungeon = "maraudon", steps = {} } end
local cave, far, zone = { map = 1414, x = 38.3, y = 57.3 }, { map = 1414, x = 60, y = 20 }, { map = 1443, x = 29, y = 62 }
local n1, xy1 = UI.PlaceName(cave)
local n2, xy2 = UI.PlaceName(zone)
emit({ n1, xy1, UI.PlaceLocation(cave), n2, xy2, UI.PlaceLocation(zone), (UI.PlaceName(far)) })` }).emitted;
	assert.deepEqual(out, ['Maraudon, outside the instance', false, 'Maraudon, outside the instance', 'Desolace', true, 'Desolace  29.0, 62.0', 'Kalimdor']);
});

// The real pages (needs the built Codex; skipped without it), with the client's own map tree and bounds (its
// WorldMapArea for the continents and the entrances' zones, as the game answers C_Map): Techbot outside Gnomeregan,
// Maraudon's outer caves and the Deadmines' outer mine are named by their dungeon, never by the continent.
const fs = require('node:fs');
const path = require('node:path');

const { localPacks } = require('./helpers/profile');
const skip = !fs.existsSync(path.join(ADDONS, 'Polestar_Codex', 'Dungeons1.lua')) && 'needs the built Codex';
const CLIENT_MAPS = `
local w = stub.world
w.addMap(1414, { name = "Kalimdor", c = 1, left = 17066.6, right = -19733.211, top = 12799.9, bottom = -11733.3, mapType = 2 })
w.addMap(1415, { name = "Eastern Kingdoms", c = 0, left = 16000, right = -19199.9, top = 7466.6, bottom = -16000, mapType = 2 })
w.addMap(1426, { name = "Dun Morogh", c = 0, left = 1802.083, right = -3122.917, top = -3877.083, bottom = -7160.417, parent = 1415, mapType = 3 })
w.addMap(1443, { name = "Desolace", c = 1, left = 4233.333, right = -262.5, top = 452.083, bottom = -2545.833, parent = 1414, mapType = 3 })
w.addMap(1436, { name = "Westfall", c = 0, left = 3016.667, right = -483.333, top = -9400, bottom = -11733.333, parent = 1415, mapType = 3 })
local getInfo = C_Map.GetMapInfo
function C_Map.GetMapInfo(id)
	local info = getInfo(id)
	local m = w.maps[id]
	if info and m and m.mapType then info.mapType = m.mapType end
	return info
end
`;
for (const [faction, race, key, level, want] of [
	['Alliance', 'Human', 'gnomeregan', 38, 'Gnomeregan, outside the instance'],
	['Horde', 'Orc', 'maraudon', 55, 'Maraudon, outside the instance'],
	['Alliance', 'Human', 'deadmines', 26, 'Deadmines, outside the instance'],
]) {
	test(`${key} (${faction}): its steps on the continent's map are named by the dungeon`, { skip }, () => {
		const packs = localPacks();
		const [names] = runAddon({ stubs: ['stub_world.lua', ...packs.stubs], before: packs.before, addons: ['Polestar'], login: true, script: `
${CLIENT_MAPS}
w.level, w.race, w.raceName, w.faction = ${level}, "${race}", "${race}", "${faction}"
local D = Polestar.Dungeons
D.Load()
D.PickUp("${key}")
stub.advance(0.5)
local out = {}
for _, s in ipairs(Polestar.Engine.GetGuide().steps) do
	for _, g in ipairs(s.goals) do
		if g.map == 1414 or g.map == 1415 then out[#out + 1] = Polestar.UI.PlaceLocation(g) end
	end
end
emit(out)` }).emitted;
		assert.ok(names.length > 0, `${key}: no step on the continent's map`);
		for (const n of names) assert.equal(n, want);
	});
}

test('#5541: a completed lower run cannot rename another objective at the same entrance', () => {
	const [names] = runAddon({ stubs: ['stub_world.lua'], addons: ['Polestar'], login: true, script: `
local UI = Polestar.UI
stub.world.addMap(1427, { name = "Searing Gorge" })
local place = { kind = "here", map = 1427, goals = { 1, 2 } }
local lower = { party = { runName = "Lower Blackrock Spire" }, status = "active" }
local view = { goals = { lower, { status = "active" } } }
local first = UI.PlaceName(place, view)
lower.status = "done"
emit({ first, (UI.PlaceName(place, view)) })` }).emitted;
	assert.deepEqual(names, ['Lower Blackrock Spire', 'Searing Gorge']);
});

test("#5541: Warlord's Command names Lower Blackrock Spire and calls for a group", { skip }, () => {
	const packs = localPacks();
	const [result] = runAddon({ stubs: ['stub_world.lua', ...packs.stubs], before: packs.before, addons: ['Polestar'], login: true, script: `
local w, D, E, UI = stub.world, Polestar.Dungeons, Polestar.Engine, Polestar.UI
w.level, w.race, w.raceName, w.faction = 58, "Orc", "Orc", "Horde"
D.Load()
D.Attune("onyxias-lair", "drakefire-h")
stub.advance(0.5)
for i, step in ipairs(E.GetGuide().steps) do
	if step.title == "Warlord's Command" then
		w.accept(4903, {
			{ text = "Overlord Wyrmthalak" }, { text = "Highlord Omokk" }, { text = "War Master Voone" },
			{ type = "item", text = "Important Blackrock Documents" },
		}, step.title)
		E.Goto(i)
		stub.advance(0.5)
		UI.GuideFrame.Render()
		local v = E.GetStepView(i)
		local pickup, run, finish = v.groups[1], v.groups[2], v.groups[3]
		local lines = {}
		for _, row in ipairs(UI.GuideFrame.rows) do
			if row:IsShown() and row.Sub:IsShown() then lines[#lines + 1] = row.Sub:GetText() end
		end
		local entrance = D.Get("blackrock-spire").entrance
		local arrow = assert(Polestar.Nav.GetTarget())
		local out = { wings = {}, note = step.note, heading = UI.GuideFrame.parts.person.Where:GetText(), line = table.concat(lines, " "),
			arrow = { arrow.map, arrow.x, arrow.y }, location = UI.PlaceLocation(run),
			entrance = { entrance.map, entrance.x, entrance.y },
			map = run.map, x = run.x, y = run.y, before = UI.PlaceName(pickup, v) or "", after = UI.PlaceName(finish, v) or "" }
		for _, gi in ipairs(run.goals) do
			local party = v.goals[gi].party
			out.wings[#out.wings + 1] = party and party.wing or false
		end
		for oi = 1, 3 do w.progress(4903, oi, 1) end
		stub.advance(0.5)
		UI.GuideFrame.Render()
		out.documents = UI.GuideFrame.parts.person.Where:GetText()
		emit(out)
	end
end` }).emitted;
	assert.deepEqual(result.wings, ['lower', 'lower', 'lower', 'lower']);
	assert.equal(result.documents, 'Lower Blackrock Spire');
	assert.equal(result.heading, 'Lower Blackrock Spire');
	assert.match(result.line, /Go to Lower Blackrock Spire with a group/);
	assert.match(result.note, /Important Blackrock Documents: inside Lower Blackrock Spire/);
	assert.deepEqual(result.arrow, result.entrance);
	assert.deepEqual(result.entrance, [1428, 32.9, 25.3]); // The shared portal inside Blackrock Mountain (#7019).
	assert.match(result.location, /Burning Steppes/);
	assert.deepEqual([result.map, result.x, result.y], result.entrance);
	assert.equal(result.before, 'Badlands');
	assert.equal(result.after, 'Badlands');
});
