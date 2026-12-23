'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const run = (script, saved) => runAddon({
	saved: saved && { Polestar: saved },
	stubs: ['stub_world.lua', 'stub_maps.lua', 'stub_party.lua'],
	addons: ['Polestar'],
	script: `
local m, p, set = stub.maps, stub.party, Polestar.Set
m.useWorld()
m.place(0, 800)
Polestar.CharState().welcomeSeen = 1
${script}`,
}).emitted;

test('a saved flight stays timed behind a closed guide after reload, through toggles and Lite mode', () => {
	const out = run(`
stub.world.onTaxi = true
stub.login()
local function check()
	stub.advance(0.6)
	emit({ PolestarGuideFrame:IsShown(), PolestarFlightTimer:IsShown(), Polestar.Maps.GetFlight() or false })
end
check()
Polestar.Fire("TOGGLE_FRAME")
check()
set("guideWindow.hideTaxi", true)
check()
set("trackers.hideWithGuide", false)
check()
set("guideWindow.hideTaxi", false)
set("trackers.hideWithGuide", true)
Polestar.SetLiteMode(true)
check()
Polestar.SetLiteMode(false)
check()
m.land()
check()`, `
PolestarDB = { settings = { trackers = { hideWithGuide = true }, ui = { shown = false } } }
PolestarCharDB = { flightNow = { toName = "Testshire", started = GetServerTime() - 12 } }`);
	assert.deepEqual(out, [
		[false, false, 'Testshire'], [true, true, 'Testshire'], [false, false, 'Testshire'],
		[false, true, 'Testshire'], [true, false, 'Testshire'], [true, true, 'Testshire'], [true, false, false],
	]);
});

test('instance tracker and party panel follow the guide through combat and instance rules, keeping their own switches', () => {
	const out = run(`
stub.login()
set("maps.instanceDisplay", true)
set("party.panel", true)
set("trackers.party.combat", "show")
set("ui.combat", "hide")
set("ui.instance", "hide")
p.join("Ana")
p.receive("Ana-TestRealm", "1P|5|0.0.1|test|3|test/g")
local function check()
	stub.advance(0.5)
	local panel = Polestar.UI.PartyPanel.Frame()
	emit({ PolestarGuideFrame:IsShown(), PolestarInstanceTracker:IsShown(), panel and panel:IsShown() or false })
end
m.enter("The Deadmines", 36, "party")
check()
set("trackers.hideWithGuide", true)
check()
m.leave()
check()
stub.inCombat = true
stub.fire("PLAYER_REGEN_DISABLED")
check()
stub.inCombat = false
stub.fire("PLAYER_REGEN_ENABLED")
check()
Polestar.Fire("TOGGLE_FRAME")
check()
set("maps.instanceDisplay", false)
Polestar.Fire("TOGGLE_FRAME")
check()
Polestar.SetLiteMode(true)
check()`);
	assert.deepEqual(out, [
		[false, true, false], [false, false, false], [true, true, true], [false, false, false],
		[true, true, true], [false, false, false], [true, false, true], [true, false, false],
	]);
});

test('the XP mark follows the guide on login, in combat and in instances without turning itself on', () => {
	run(`
stub.world.setLevel(10)
local bar = CreateFrame("Frame", nil, UIParent)
bar.StatusBar = CreateFrame("StatusBar", nil, bar)
bar:SetSize(565, 11)
StatusTrackingBarManager = { barContainers = { { bars = { bar } } } }
StatusTrackingBarInfo = { BarsEnum = { Experience = 1 } }
Polestar.Engine.LevelTarget = function() return 12 end
set("ui.shown", false)
set("ui.combat", "hide")
set("ui.instance", "hide")
set("trackers.hideWithGuide", true)
stub.login()
local function check(expected, why)
	stub.advance(0.5)
	local mark = Polestar.QoL.XPMark.frame
	assert((mark and mark:IsShown() or false) == expected, why)
end
check(false, "closed on login")
set("ui.shown", true)
check(true, "opened")
Polestar.SetPaused(true)
check(false, "paused")
Polestar.SetPaused(false)
check(true, "resumed")
Polestar.SetHidden(true)
check(false, "Polestar hidden")
Polestar.SetHidden(false)
check(true, "Polestar restored")
stub.inCombat = true
stub.fire("PLAYER_REGEN_DISABLED")
check(false, "combat")
stub.inCombat = false
stub.fire("PLAYER_REGEN_ENABLED")
check(true, "out of combat")
m.enter("The Deadmines", 36, "party")
check(false, "inside")
m.leave()
check(true, "outside")
Polestar.SetLiteMode(true)
check(false, "Lite")
Polestar.SetLiteMode(false)
check(true, "Full")
set("qol.xpTargetMark", false)
set("ui.shown", false)
set("ui.shown", true)
check(false, "disabled")`);
});
