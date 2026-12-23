'use strict';
// Exercise the menu with the real Engine, quest log integration and pin renderer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');
const { TEST_PACK } = require('./helpers/packs');

test('an unaccepted quest keeps its tick and skip hint and previews without changing the route', () => {
	const [out] = runAddon({
		stubs: ['stub_world.lua', 'stub_maps.lua', 'stub_packs.lua'],
		before: 'stub.maps.useWorld(); stub.maps.withMapCanvas(); stub.maps.place(0, 800)',
		addons: ['Polestar', 'Polestar_Skins'],
		script: `
${TEST_PACK}
local P, m = Polestar, stub.maps
P.RegisterGuide({ id = "test/map", pack = "test", title = "Map", steps = {
	{ goals = { { t = "accept", quest = 7, title = "Kobold Camp Cleanup", map = 9000, x = 25, y = 70 } } },
	{ goals = { { t = "goto", map = 9000, x = 65, y = 40 } } },
} })
local selected, opened = 0, 0
C_QuestLog.SetSelectedQuest = function() selected = selected + 1 end
C_Map.OpenWorldMap = function(map) opened = opened + 1; m.showMap(map) end
stub.login()
P.Engine.SetGuide("test/map")
P.Set("ui.shown", true)
stub.advance(0.5)
P.Nav.SetTarget(9000, 90, 90, "My waypoint")
local target = assert(P.Nav.GetTarget())
local GF, pins = P.UI.GuideFrame, P.Pins
local function menu(row)
	stub.RunScript(row, "OnClick", "RightButton")
	local items = {}
	for _, r in ipairs(PolestarMenu.rows) do
		if r:IsShown() then items[r.Text:GetText()] = r end
	end
	return items
end
local function preview(items, x, y)
	assert(not items["Show on map"].psItem.disabled)
	items["Show on map"]:Click()
	assert(WorldMapFrame:IsShown() and m.viewMap == 9000)
	local found = 0
	for _, frame in ipairs(pins.GetWorldFrames("pins")) do
		local d = frame.data
		if d.layer.name == "maps.guidePoint" then
			assert(d.x == x and d.y == y and frame:IsShown())
			found = found + 1
		end
	end
	assert(found == 1 and #pins.GetMinimapFrames("maps.guidePoint") == 0)
	WorldMapFrame:Hide()
	assert(not pins.GetLayer("maps.guidePoint"))
	assert(P.Nav.GetTarget() == target and P.Engine.GetStepIndex() == 1)
end
local tip
for _, atlas in ipairs({ false, true }) do
	if atlas then P.Set("ui.skin", "atlas"); assert(P.Theme.SetLayout("atlas")) end
	for _, compact in ipairs({ false, true }) do
		P.Set("ui.compact", compact)
		stub.advance(0.2)
		local row
		for _, r in ipairs(GF.rows) do
			if r:IsShown() and r.psGoal and r.psGoal.quest == 7 then row = r end
		end
		stub.RunScript(assert(row), "OnEnter")
		tip = GameTooltip.lines
		stub.RunScript(row, "OnLeave")
		local items = menu(row)
		assert(items["Show in quest log"].psItem.disabled and items["Skip this quest"])
		preview(items, 25, 70)
	end
end
P.UI.StepList.Toggle(true)
preview(menu(P.UI.StepList.rowOf[2]), 65, 40)
emit({ tip = tip, opened = opened, selected = selected })`,
	}).emitted;
	assert.equal(out.opened, 5);
	assert.equal(out.selected, 0);
	assert.ok(out.tip.includes('Right-click to show on map'), out.tip);
	assert.ok(out.tip.includes('Right-click to tick it done or skip this quest'), out.tip);
});

test('OpenMap can place the preview on its stitched world even outside the host zone', () => {
	const [out] = runAddon({
		stubs: ['stub_world.lua', 'stub_maps.lua'],
		before: 'stub.maps.useWorld(); stub.maps.withMapCanvas(); stub.maps.place(0, 800)',
		addons: ['Polestar'],
		login: true,
		script: `
local P, m = Polestar, stub.maps
C_Map.OpenWorldMap = m.showMap
OpenMapAPI = {
	IsStitched = function() return true end,
	CanvasFromWorldPos = function(c, wx, wy)
		if c == 0 and wx == -400 and wy == 500 then return 0.6, 0.3 end
	end,
}
P.Maps.GuidePointMenuItem({ map = 9000, x = 25, y = 70 }, "Preview").onClick()
local function point()
	for _, frame in ipairs(P.Pins.GetWorldFrames("pins")) do
		local d = frame.data
		if d.layer.name == "maps.guidePoint" then return { d.x, d.y } end
	end
	return false
end
m.showMap(947)
local stitched = point()
OpenMapAPI.CanvasFromWorldPos = function() error("unavailable") end
m.showMap(9000)
emit({ stitched = stitched, fallback = point() })`,
	}).emitted;
	assert.deepEqual(out.stitched, [60, 30]);
	assert.deepEqual(out.fallback, [25, 70]);
});
