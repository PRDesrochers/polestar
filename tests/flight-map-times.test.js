'use strict';
// The flight map says how long each flight takes before it is picked (#1981):
// Maps/FlightTimer.lua adds the time to the tooltip the client's TaxiButton<i>
// shows, over the small travel world of stub_maps.lua.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const FILES = ['Core/Core.xml', 'Theme/Theme.xml', 'Nav/Nav.xml', 'Maps/Maps.xml'];

const run = (script) => runAddon({
	stubs: ['stub_world.lua', 'stub_maps.lua'],
	before: `stub.maps.useWorld(); stub.maps.place(0, 800); stub.world.faction = "Alliance"`,
	addons: [{ name: 'Polestar', files: FILES }],
	login: true,
	script: `
local M, m = Polestar.Maps, stub.maps
Polestar.Nav.RegisterTravelData(m.travel, true)
local flags = Polestar.CharState().flags
flags.taxi, flags.taxiSeen = { [1] = true, [2] = true, [3] = true }, { [0] = true }
TaxiFrame = CreateFrame("Frame", "TaxiFrame", UIParent)
-- The flight map as TaxiFrame.lua lays it out: a button per node, whose OnEnter writes the name.
local function open(current, reach)
	for i = 1, #reach + 1 do
		local b = _G["TaxiButton" .. i]
		if not b then
			b = CreateFrame("Button", "TaxiButton" .. i, TaxiFrame)
			b:SetScript("OnEnter", function(self)
				GameTooltip:SetOwner(self, "ANCHOR_RIGHT")
				GameTooltip:AddLine(TaxiNodeName(i))
				GameTooltip:Show()
			end)
		end
		b:Show()
	end
	m.openTaxi(current, reach)
	stub.advance(0.1)
end
local function hover(i)
	local b = _G["TaxiButton" .. i]
	stub.RunScript(b, "OnEnter")
	local lines = {}
	for k, v in ipairs(GameTooltip.lines) do lines[k] = v end
	return lines
end
${script}`,
}).emitted[0];

const MID = 'Mid Camp, Testshire', EAST = 'East Hold, Testshire';

test('a destination\'s tooltip on the flight map says the flight\'s time: an estimate, then the time flown', () => {
	const out = run(`
open(1, { 3, 2 })
local first = { hover(1), hover(2), hover(3) }
M.LearnFlight(1, 3, nil, nil, 40)
emit({ first = first, learned = hover(2), took = #m.took })`);
	assert.deepEqual(out.first, [['West Hold, Testshire'], [MID, 'In flight | ≈0:35'], [EAST, 'In flight | ≈1:11']],
		'nothing where the player stands; 1000 yd at 30 yd/s + 2 s, and twice that by way of Mid Camp');
	assert.deepEqual(out.learned, [MID, 'In flight | 0:40']);
	assert.equal(out.took, 0, 'hovering flies nowhere');
});

test('opening the map again adds one line, from the flight master the player is at now', () => {
	const out = run(`
open(1, { 3, 2 })
m.taxi = nil
stub.fire("TAXIMAP_CLOSED")
M.LearnFlight(3, 2, nil, nil, 50)
open(3, { 1, 2 })
emit(hover(3))`);
	assert.deepEqual(out, [EAST, 'In flight | 0:50']);
});

test('no line with the flight timer off, in Lite Mode, with Polestar hidden, or for a node with no flight', () => {
	const out = run(`
open(1, { 3, 4 })
local r = { none = hover(3) }
Polestar.Set("maps.flightTimer", false)
r.off = hover(2)
Polestar.Set("maps.flightTimer", true)
Polestar.SetLiteMode(true)
r.lite = hover(2)
Polestar.SetLiteMode(false)
Polestar.SetHidden(true)
r.hidden = hover(2)
Polestar.SetHidden(false)
r.back = hover(2)
emit(r)`);
	assert.deepEqual(out, { none: ['Red Fort, Testshire'], off: [MID], lite: [MID], hidden: [MID], back: [MID, 'In flight | ≈0:35'] });
});
