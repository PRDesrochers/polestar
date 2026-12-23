'use strict';
// Own.hereDistance (the while-here poll) measures a work goal's spots from the player's world point. While the
// player stands on the same point it keeps the nearest spot it found (the spots, their levels and their resolved
// places do not change under one list); a step, a level cap that moves, or another spots list measures again.
// The count: how often the spots' own `lvl` is read (once per spot per measure) over polls of a standing player.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

// The simulated map is 3000 yd wide: 1 of x is 30 yd. The goal's spots sit at x 40 (west) and x 60 (east), y 50.
const SCRIPT = `
w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 41, 50)
w.setLevel(8)
Polestar.RegisterPack({ addon = "Polestar_Test", id = "test", format = 1, title = "Test", author = "Test", version = "1", license = "MIT" })
Polestar.Set("behavior.suggestFrom", "test")
local west, east, high = { x = 40, y = 50, r = 5 }, { x = 60, y = 50, r = 5 }, { x = 45, y = 50, r = 5, lvl = 30 }
Polestar.RegisterGuide({ id = "test/lvl", pack = "test", title = "Leveling", category = "Leveling", minLevel = 1, maxLevel = 60,
	steps = {
		{ goals = { { t = "task", text = "Wait for the boat" } } },
		{ goals = { { t = "kill", quest = 7, target = "Kobold Vermin", npc = 6, oi = 1, count = 10, map = 1429, x = 40, y = 50,
			only = { factions = { "Alliance" } }, spots = { west, east, high } } } },
	} })
stub.login()
w.accept(7, { 10 }, "Kobold Camp Cleanup")
Polestar.Set("behavior.whileHereTurnins", true); Polestar.Set("ui.shown", true)
stub.fire("QUEST_LOG_UPDATE"); stub.advance(0.6)
E = Polestar.Engine
E.OpenTab("test/lvl", true)
stub.advance(0.6); stub.advance(0.6)
local own
for i = 1, 255 do
	local k, v = debug.getupvalue(E.AimWhileHere, i)
	if k == "Own" then own = v; break end
end
reads = 0
-- Only the reads made by Own.hereDistance count (other readers of the spots poll too).
local probe = { __index = function(_, k)
	if k == "lvl" then
		local info = debug.getinfo(2, "n")
		if info and info.name == "hereDistance" then reads = reads + 1 end
	end
end }
setmetatable(west, probe); setmetatable(east, probe)
-- Polls of a player standing on x; the reads Own.hereDistance made.
function poll(x, n)
	w.moveTo(1429, x, 50)
	reads = 0
	for _ = 1, n or 6 do stub.advance(1.1) end
	return reads
end
-- The yards the line shows to its nearest spot.
function yards()
	for _, v in ipairs(E.GetWhileHereList()) do if v.quest == 7 then return v.yards end end
end
`;

const run = (script, before) => runAddon({ before, stubs: ['stub_world.lua'], addons: ['Polestar'], script: `${SCRIPT}\n${script}` }).emitted[0];

test('a standing player measures the goal\'s spots once, not on every poll', () => {
	const out = run(`
local first = poll(41, 1)
local still = poll(41, 8)
emit({ first = first, still = still })`);
	assert.ok(out.still <= 4, `${out.still} spot level reads over 8 polls of a standing player (at most 4, a few for the poll in flight)`);
});

test('moving to another point measures again and the nearest spot follows the player', () => {
	const out = run(`
poll(41, 4)
local west = yards()
local moved = poll(59, 4)
local east = yards()
poll(41, 4)
emit({ west = west, east = east, moved = moved, back = yards() })`);
	assert.equal(out.west, 30, 'one step east of the west spot');
	assert.equal(out.east, 30, 'one step west of the east spot');
	assert.ok(out.moved > 0, 'a new point reads the spots');
	assert.equal(out.back, 30);
});

test('a spot above the level cap counts once the player has levelled into it, on the same point', () => {
	const out = run(`
poll(45.2, 4)
local capped = yards()
w.setLevel(29)
poll(45.2, 4)
emit({ capped = capped, risen = yards() })`);
	assert.ok(out.capped > 100, `the spot at 45 (level 30) is left out at level 8: ${out.capped} yd to the west spot`);
	assert.ok(out.risen < 10, `at level 29 it is in: ${out.risen} yd`);
});

test('a changed default level or replacement list at the same point remeasures the eligible spots', () => {
	const out = run(`
local e = assert(own.hereAll[1])
local goal = e.goal
local c, x, y = Polestar.Compat.GetPlayerWorldPosition()
local function distance(continent)
	return own.hereDistance(e, continent or c, x, y) or false
end
local r = { first = distance(), other = distance(c + 1) }
r.back = distance()
goal.lvl = 30
r.capped = distance()
goal.lvl = nil
goal.spots = { east }
r.east = distance()
e.wait = { [east] = true }
r.waiting = distance()
e.wait = nil
r.ready = distance()
emit(r)`);
	assert.deepEqual(out, { first: 30, other: false, back: 30, capped: false, east: 570, waiting: false, ready: 570 });
});

test('the same point follows the active guide, replaced steps and the live step', () => {
	const out = run(`
local function check()
	poll(41, 4)
	return yards() or false
end
local function steps(x)
	return {
		{ goals = { { t = "task", text = "Wait for the boat" } } },
		{ goals = { { t = "kill", quest = 7, target = "Kobold Vermin", npc = 6, oi = 1, count = 10, map = 1429, x = x, y = 50,
			spots = { { x = x, y = 50, r = 5 } } } } },
	}
end
local r = { first = check() }
assert(Polestar.RegisterGuide({ id = "test/other", pack = "test", title = "Other", category = "Leveling", minLevel = 1,
	maxLevel = 60, steps = steps(44) }))
assert(E.OpenTab("test/other", true))
r.other = check()
assert(Polestar.Guides.ReplaceSteps("test/other", steps(43)))
assert(E.ReloadTab("test/other"))
r.replaced = check()
assert(E.OpenTab("test/lvl", true))
r.back = check()
E.ToggleGoal(1, 1)
r.live = check()
r.step = E.GetLiveStep()
emit(r)`);
	assert.deepEqual(out, { first: 30, other: 90, replaced: 60, back: 30, live: false, step: 2 });
});

test('the work line follows settings, instance holds and quest log changes at rest', () => {
	const out = run(`
local function check()
	poll(45, 4)
	return yards() or false
end
local r = { first = check() }
Polestar.Set("behavior.whileHereRadius", 60)
r.small = check()
Polestar.Set("behavior.whileHereRadius", 180)
r.wide = check()
Polestar.Set("behavior.whileHere", false)
r.off = check()
Polestar.Set("behavior.whileHere", true)
r.on = check()
w.inInstance = true
stub.fire("PLAYER_ENTERING_WORLD")
r.inside = check()
w.inInstance = false
stub.fire("PLAYER_ENTERING_WORLD")
r.outside = check()
w.abandon(7)
r.abandoned = check()
w.accept(7, { 10 }, "Kobold Camp Cleanup")
r.accepted = check()
w.progress(7, 1, 4)
r.partial = check()
r.left = E.GetWhileHere().left
w.progress(7, 1, 10)
r.finished = check()
w.turnIn(7)
r.handed = check()
emit(r)`);
	assert.deepEqual(out, { first: 150, small: false, wide: 150, off: false, on: 150, inside: false, outside: 150,
		abandoned: false, accepted: 150, partial: 150, left: 6, finished: false, handed: false });
});

test('nearby outdoor work crosses outdoor borders but stops at capital gates and other continents', () => {
	const out = run(`
local function change(map, name, continent)
	w.addMap(map, { name = name, c = continent, left = 1500, right = -1500, top = 500, bottom = -1500 })
	w.moveTo(map, 41, 50)
	w.setZone(name)
	for _ = 1, 4 do stub.advance(1.1) end
	return yards() or false
end
poll(41, 4)
local r = { first = yards() }
r.border = change(1436, "Westfall", 0)
r.city = change(1453, "Stormwind City", 0)
r.outside = change(1429, "Elwynn Forest", 0)
r.away = change(1413, "The Barrens", 1)
r.back = change(1429, "Elwynn Forest", 0)
emit(r)`);
	assert.deepEqual(out, { first: 30, border: 30, city: false, outside: 30, away: false, back: 30 });
});

test('picking a faction reveals its nearby work without moving or changing level', () => {
	const out = run(`
poll(41, 4)
local before = yards() or false
w.faction = "Alliance"
stub.fire("NEUTRAL_FACTION_SELECT_RESULT")
poll(41, 4)
emit({ before = before, after = yards() or false })`, 'stub.world.faction = "Neutral"');
	assert.deepEqual(out, { before: false, after: 30 });
});

test('the shortlist releases measured work when Dynamic Questing is switched off', () => {
	const out = run(`
poll(41, 4)
own.herePick(Polestar.Compat.GetPlayerWorldPosition())
local old = setmetatable({ assert(own.herePicked[1]) }, { __mode = "v" })
Polestar.Set("behavior.whileHere", false)
poll(41, 4)
collectgarbage("collect")
emit({ released = old[1] == nil })`);
	assert.equal(out.released, true);
});
