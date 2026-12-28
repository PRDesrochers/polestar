'use strict';
// The waypoint arrow's right-click menu (Nav/Prompts.lua, Nav/Nearby.lua):
// right-clicking the arrow opens a popover menu with contextual waypoint
// actions (skip leg, next spot, back to the guide, clear waypoint), Nearby
// services (with Back navigation), arrow controls (lock, hide, reset position)
// and Arrow settings. Against the real Core, Theme and Nav with stub_nav.lua.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function run(script) {
	return runAddon({
		stubs: ['stub_nav.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Theme/Theme.xml', 'Nav/Nav.xml'] }],
		login: true,
		script: `
local N, nav, W = Polestar.Nav, stub.nav, Polestar.Widgets
local P, A = N.prompts, N.arrow
nav.Compat.GetSkillRank = function() return 0 end
local m, x, y = nav.mapPoint(200, 0)
nav.setWaypoint({ map = m, x = x, y = y, label = "Talk to Marshal Dughan", stepIndex = 1, goalIndex = 1, kind = "talk", r = 8 })

local opened = {}
local origShow, origHide, origShown = W.ShowMenu, W.HideMenu, W.MenuShown
local menuOwner = nil
W.ShowMenu = function(anchor, items, opts)
	menuOwner = anchor
	opened[#opened + 1] = { anchor = anchor, items = items, opts = opts }
end
W.HideMenu = function()
	menuOwner = nil
end
W.MenuShown = function(owner)
	return menuOwner ~= nil and (not owner or menuOwner == owner)
end

local function labels(items)
	local out = {}
	for _, it in ipairs(items) do
		out[#out + 1] = it.separator and "-" or it.text
	end
	return out
end

local function submenus(items)
	local out = {}
	for _, it in ipairs(items) do if it.submenu then out[#out + 1] = it.text end end
	return out
end

local function findItem(items, text)
	for _, it in ipairs(items) do
		if not it.separator and it.text == text then return it end
	end
end

local function rightClick(upInside)
	stub.RunScript(A.frame, "OnMouseUp", "RightButton", upInside)
end
${script}`,
	}).emitted;
}

test('right-clicking the arrow opens its menu with waypoint, nearby, arrow and settings groups, and a second right-click closes it', () => {
	const [out] = run(`
		rightClick()
		local first = opened[1]
		local shownAfterFirst = W.MenuShown(A.frame)
		rightClick()
		local shownAfterSecond = W.MenuShown(A.frame)
		rightClick(false)
		local shownAfterDragOff = W.MenuShown(A.frame)
		local reset = findItem(first.items, "Reset arrow position")
		local lock = findItem(first.items, "Lock arrow")
		emit({
			count = #opened,
			short = first.opts and first.opts.short or false,
			labels = labels(first.items),
			shownAfterFirst = shownAfterFirst,
			shownAfterSecond = shownAfterSecond,
			shownAfterDragOff = shownAfterDragOff,
			resetDisabled = reset and reset.disabled or false,
			lockChecked = lock and lock.checked or false,
			submenus = submenus(first.items),
		})`);
	assert.equal(out.count, 1);
	assert.equal(out.short, true, 'the arrow menu is a short action menu with no filter box');
	assert.equal(out.shownAfterFirst, true);
	assert.equal(out.shownAfterSecond, false, 'right-clicking again toggles the menu closed');
	assert.equal(out.shownAfterDragOff, false, 'releasing outside the arrow does not open the menu');
	assert.equal(out.resetDisabled, true, 'Reset arrow position is disabled at the default position');
	assert.equal(out.lockChecked, false, 'Lock arrow reflects ui.lockHud');
	assert.deepEqual(out.labels, [
		'Nearby services',
		'-',
		'Route style',
		'Point arrow at end goal',
		'Arrival sound',
		'-',
		'Lock arrow',
		'Hide arrow',
		'Reset arrow position',
		'-',
		'Arrow settings',
	]);
	assert.deepEqual(out.submenus, ['Nearby services', 'Route style'], 'the rows that open another list carry its arrow (#7474)');
});

test('contextual items: manual override, multi-spot objective, held corpse target and no target', () => {
	const [out] = run(`
		local cycled = 0
		nav.Engine.CycleSpot = function() cycled = cycled + 1; return 2 end
		nav.setWaypoint({ map = m, x = x, y = y, label = "Kill Kobolds", stepIndex = 1, goalIndex = 1, kind = "kill", r = 8, spots = { { x = x, y = y } } })
		local spotItems = P.MenuItems(A.frame)
		findItem(spotItems, "Next spot").onClick()

		N.SetTarget(m, 60, 60, "Manual point")
		local overrideItems = P.MenuItems(A.frame)
		findItem(overrideItems, "Back to the guide").onClick()
		local backToGuide = not N.IsOverride() and N.GetTarget() ~= nil

		N.Hold(m, 40, 40, "Your corpse")
		local heldItems = P.MenuItems(A.frame)
		N.Unhold()

		N.ClearTarget()
		local emptyItems = P.MenuItems(A.frame)
		emit({
			spotLabels = labels(spotItems),
			cycled = cycled,
			overrideLabels = labels(overrideItems),
			backToGuide = backToGuide,
			heldLabels = labels(heldItems),
			emptyLabels = labels(emptyItems),
		})`);
	assert.ok(out.spotLabels.includes('Next spot'));
	assert.ok(!out.spotLabels.includes('Clear waypoint'), "the guide's own goal is never cleared from the menu");
	assert.equal(out.cycled, 1, 'Next spot advances the area objective');
	assert.ok(out.overrideLabels.includes('Back to the guide'));
	assert.ok(out.overrideLabels.includes('Clear waypoint'));
	assert.equal(out.backToGuide, true, 'Back to the guide returns to the guide waypoint');
	assert.ok(!out.heldLabels.includes('Clear waypoint'), 'a held corpse target cannot be cleared');
	assert.ok(!out.heldLabels.includes('Back to the guide'));
	assert.ok(!out.emptyLabels.includes('Clear waypoint'), 'no Clear waypoint when there is no target');
	assert.notEqual(out.emptyLabels[0], '-', 'no leading separator when there are no waypoint actions');
});

test('actions: clear waypoint, lock arrow, hide arrow, reset arrow position and arrow settings', () => {
	const [out] = run(`
		local shownSection, wasHidden = nil, nil
		Polestar.UI = { ShowOptions = function(section) shownSection = section; wasHidden = Polestar.Hidden() end }
		Polestar.Set("nav.arrowPos", { point = "CENTER", relPoint = "CENTER", x = 10, y = -20 })
		Polestar.SetHidden(true)
		-- A waypoint of your own: the one target the menu clears.
		N.SetTarget(m, 60, 60, "Manual point")

		local items = P.MenuItems(A.frame)
		local reset = findItem(items, "Reset arrow position")
		local resetEnabled = not reset.disabled
		reset.onClick()
		local posAfterReset = Polestar.Get("nav.arrowPos")

		findItem(items, "Lock arrow").onClick()
		local locked = Polestar.Get("ui.lockHud")
		local lockCheckedAfter = findItem(P.MenuItems(A.frame), "Lock arrow").checked

		findItem(items, "Arrow settings").onClick()

		findItem(items, "Clear waypoint").onClick()
		local targetAfterClear = N.GetTarget()

		findItem(items, "Hide arrow").onClick()
		local arrowAfterHide = Polestar.Get("nav.arrow")

		emit({
			resetEnabled = resetEnabled,
			posAfterReset = posAfterReset == nil,
			locked = locked,
			lockCheckedAfter = lockCheckedAfter,
			shownSection = shownSection,
			wasHidden = wasHidden,
			targetAfterClear = targetAfterClear == nil,
			arrowAfterHide = arrowAfterHide,
		})`);
	assert.equal(out.resetEnabled, true);
	assert.equal(out.posAfterReset, true);
	assert.equal(out.locked, true);
	assert.equal(out.lockCheckedAfter, true);
	assert.equal(out.shownSection, 'arrow', 'Arrow settings opens the Arrow options page');
	assert.equal(out.wasHidden, false, 'Arrow settings unhides Polestar before opening options');
	assert.equal(out.targetAfterClear, true);
	assert.equal(out.arrowAfterHide, false);
});

test('Nearby services opens anchored to the arrow with a Back button that returns to the arrow menu', () => {
	const [out] = run(`
		rightClick()
		local nearRow = findItem(opened[1].items, "Nearby services")
		nearRow.onClick()
		local nearPage = opened[2]
		local backRow = findItem(nearPage.items, "Back")
		backRow.onClick()
		local backMenu = opened[3]
		emit({
			nearCount = #nearPage.items,
			firstNear = nearPage.items[1].text,
			hasRepair = findItem(nearPage.items, "Repair") ~= nil,
			hasVendor = findItem(nearPage.items, "Vendor") ~= nil,
			returned = findItem(backMenu.items, "Arrow settings") ~= nil,
			menuStillShown = W.MenuShown(A.frame),
		})`);
	assert.equal(out.firstNear, 'Back');
	assert.equal(out.hasRepair, true);
	assert.equal(out.hasVendor, true);
	assert.equal(out.returned, true, 'Back reopens the arrow menu');
	assert.equal(out.menuStillShown, true, 'Back does not toggle the menu closed');
});

test('route style, route lines and arrival sound settings work from the arrow menu', () => {
	const [out] = run(`
		Polestar.RegisterDefaults("nav", { routeLines = true })
		rightClick()
		local items = opened[1].items
		local styleRow = findItem(items, "Route style")
		local linesRow = findItem(items, "Route lines")
		local soundRow = findItem(items, "Arrival sound")

		local linesBefore, soundBefore = linesRow.checked, soundRow.checked
		linesRow.onClick()
		soundRow.onClick()

		styleRow.onClick()
		local stylePage = opened[2]
		local balancedChecked = findItem(stylePage.items, "Balanced").checked
		findItem(stylePage.items, "Roads").onClick()
		local styleAfter = Polestar.Get("nav.routeStyle")
		findItem(stylePage.items, "Back").onClick()
		local returned = findItem(opened[3].items, "Arrow settings") ~= nil

		emit({
			linesBefore = linesBefore,
			linesAfter = Polestar.Get("nav.routeLines"),
			soundBefore = soundBefore,
			soundAfter = Polestar.Get("nav.arrivalSound"),
			styleLabels = labels(stylePage.items),
			balancedChecked = balancedChecked,
			styleAfter = styleAfter,
			returned = returned,
		})`);
	assert.equal(out.linesBefore, true);
	assert.equal(out.linesAfter, false);
	assert.equal(out.soundBefore, true);
	assert.equal(out.soundAfter, false);
	assert.deepEqual(out.styleLabels, ['Back', '-', 'Fastest', 'Balanced', 'Roads']);
	assert.equal(out.balancedChecked, true);
	assert.equal(out.styleAfter, 'roads');
	assert.equal(out.returned, true);
});

test('hiding the arrow closes its open menu, and hovering shows the right-click hint', () => {
	const [out] = run(`
		local tipLines = {}
		GameTooltip = {
			SetOwner = function() end,
			SetText = function() end,
			AddLine = function(_, text) tipLines[#tipLines + 1] = text end,
			Show = function() end,
			Hide = function() end,
			GetOwner = function() return A.frame end,
		}
		stub.RunScript(A.frame, "OnEnter")
		rightClick()
		local shownBeforeHide = W.MenuShown(A.frame)
		A.frame:Hide()
		local shownAfterHide = W.MenuShown(A.frame)
		emit({
			tipLines = tipLines,
			shownBeforeHide = shownBeforeHide,
			shownAfterHide = shownAfterHide,
		})`);
	assert.ok(out.tipLines.includes('Right-click: menu'), `tooltip mentions right-click menu: ${out.tipLines}`);
	assert.equal(out.shownBeforeHide, true);
	assert.equal(out.shownAfterHide, false, 'hiding the arrow closes its open menu');
});

test('end goal toggles from the arrow menu and keeps floor and corpse guidance (#6965)', () => {
	const [out] = run(`
		local function toggle() return findItem(P.MenuItems(A.frame), "Point arrow at end goal") end
		assert(Polestar.Get("nav.arrowEndGoal") == false and not toggle().checked)
		toggle().onClick()
		assert(toggle().checked)
		N.walk.Aim = function() return 0, 0, 400, 600 end
		local function distance() return (select(2, N.Sample())) end
		nav.indoors = true
		local indoor = distance()
		nav.indoors = nil
		local unknown = distance()
		nav.indoors = false
		local outdoor = distance()
		N.Hold(m, x, y, "Your corpse")
		local corpse = distance()
		N.Unhold()
		N.walk.Floor = function() return 10 end
		nav.place(190, 0)
		nav.setWaypoint({ map=m, x=x, y=y, z=40, kind="talk", r=8, label="Upstairs" })
		local upstairs = distance()
		emit({ indoor=indoor, unknown=unknown, outdoor=outdoor, corpse=corpse, upstairs=upstairs, hint=N.FloorHint() })`);
	assert.deepEqual(out, { indoor: 600, unknown: 600, outdoor: 200, corpse: 600, upstairs: 600, hint: 'up' });
});

test('end goal keeps a cross-continent trip on the boarding side and respects checked walks (#6965)', () => {
	const [out] = run(`
		nav.faction = "Alliance"
		nav.useTravelWorld()
		nav.place(0, 0, 1)
		Polestar.Set("nav.arrowEndGoal", true)
		N.SetTarget(9000, 45, 90, "Docks quest")
		local legs = N.GetRoute()
		assert(legs[2].kind == "boat")
		N.walk.Aim = function() return 1, 0, 75, 520 end
		local _, dock, _, dx, dy = N.Sample()
		local _, progress = N.travel.Progress()
		legs[1].interiorMouth = 30
		local _, checked = N.Sample()
		legs[1].interiorMouth = nil
		-- Directly below a boarding point, the path still leads to the ramp.
		legs[1].to.z = 40
		N.walk.Floor = function() return 10 end
		nav.place(400, 0, 1)
		local _, below = N.Sample()
		legs[1].to.z = nil
		local board = N.Sample()
		emit({ dock=dock, dx=dx, dy=dy, progress=progress, checked=checked, below=below, board=board, leg=N.travel.CurrentLeg().kind })`);
	assert.deepEqual(out, { dock: 400, dx: 400, dy: 0, progress: 520, checked: 520, below: 520, board: 'instruction', leg: 'boat' });
});

test('a split walk samples the path once and keeps its door before the final goal (#6965)', () => {
	const [out] = run(`
		Polestar.Set("nav.arrowEndGoal", true)
		local legs = N.GetRoute()
		local whole = legs[1]
		local parent = { c=0, wx=200, wy=0, leg=whole }
		legs[1] = { kind="walk", parent=parent, to={ c=0, wx=0, wy=80 },
			choke={ kind="door" }, seg=2, stop=3, tail=220 }
		legs[2] = whole
		local calls = 0
		N.walk.Passed = function() return false end
		N.walk.Aim = function(...)
			calls = calls + 1
			return 0, 0, 40, 320
		end
		local _, distance, _, dx, dy = N.Sample()
		emit({ calls=calls, distance=distance, dx=dx, dy=dy })`);
	assert.deepEqual(out, { calls: 1, distance: 100, dx: 0, dy: 40 });
});

test('end goal never substitutes an underwater point for its dry approach (#6965)', () => {
	const [out] = run(`
		Polestar.Set("nav.arrowEndGoal", true)
		nav.Compat.GetPlayerUnitPosition = function() return 0, 0, 10, 0 end
		IsSwimming = function() return false end
		N.StaticSubmergedGoal = function() return 5 end
		N.SetTarget(m, x, y, "Underwater", nil, nil, -10)
		N.walk.Aim = function() return 0, 0, 80, 320 end
		local state, distance, _, dx, dy = N.Sample()
		N.walk.Aim = function() return 0, 200, 0, 200 end
		emit({ state=state, distance=distance, dx=dx, dy=dy, atWater=N.Sample() })`);
	assert.deepEqual(out, { state: 'travel', distance: 320, dx: 0, dy: 80, atWater: 'unmapped' });
});

test('end goal uses the indoor reading from this tick for walks and travel stops', () => {
	const [out] = run(`
		Polestar.Set("nav.arrowEndGoal", true)
		local reads, laterIndoor, continent = 0, false, 0
		nav.Compat.IsIndoors = function()
			reads = reads + 1
			return laterIndoor
		end
		N.walk.Aim = function() return continent, 0, 75, 520 end
		local function sample(inside)
			-- A second check would give the opposite answer.
			laterIndoor = inside == false
			reads = 0
			local _, distance, _, dx, dy = N.Sample(nil, nil, nil, nil, inside, true)
			return {distance, dx, dy, reads}
		end
		local function bearings()
			return {sample(false), sample(true), sample(nil)}
		end
		local walks = bearings()
		continent = 1
		nav.faction = "Alliance"
		nav.useTravelWorld()
		nav.place(0, 0, continent)
		N.SetTarget(9000, 45, 90, "Docks quest")
		assert(N.GetRoute()[2].kind == "boat")
		local stops = bearings()
		local _, progress = N.travel.Progress()
		emit({ walks, stops, progress })`);
	const bend = [520, 0, 75, 0];
	assert.deepEqual(out, [[[200, 200, 0, 0], bend, bend], [[400, 400, 0, 0], bend, bend], 520]);
});
