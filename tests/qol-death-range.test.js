'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

// The real death helper and arrow, with distances in world yards from the corpse.
function run(script) {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: ['Polestar'],
		login: true,
		script: `
local C, Q, N = Polestar.Compat, Polestar.QoL, Polestar.Nav
local ghost, inside, distance, height = false, false, 0, -12
local messages, runs = 0, 0
Polestar.Print = function(line)
	if line == "You can resurrect here." then messages = messages + 1 end
	if line:find("^Run back to your corpse") then runs = runs + 1 end
end
UnitIsGhost = function() return ghost end
UnitIsDeadOrGhost = UnitIsGhost
C_DeathInfo = { GetCorpseMapPosition = function() return { x = 0.4, y = 0.6 } end }
C.IsInInstance = function() return inside, inside and "party" or "none" end
C.GetPlayerMapPosition = function() return 1429, 40, 60 end
C.GetContinentMap = function() end
C.MapToWorld = function(map, x, y) return 1415, x * 10, y * 10 end
C.GetPlayerWorldPosition = function() return 1415, 400 + distance, 600 end
C.GetPlayerInfo = function() return { level = 9 } end
N.walk.Floor = function() return height end
Q.data.spiritHealers = {}
local function die()
	ghost, distance = false, 0
	stub.fire("PLAYER_DEAD")
	ghost = true
end
local function move(d, z)
	distance, height = d, z
	local a = Q.Death.Update()
	local t = N.GetTarget()
	emit({ reached = a.reached, label = t.label, z = t.z, messages = messages, runs = runs, arrow = N.Sample() })
end
${script}`,
	}).emitted;
}

test('#3013: account for height and diagonal distance before resting, including after a floor change', () => {
	const out = run(`
die()
move(0, 60)
move(32, 18)
move(32, 12) -- 32 across and 24 up: exactly 40
move(0, 29)  -- 41 up, even though still within the horizontal hysteresis band
`);
	assert.deepEqual(out.map(t => t.reached), [false, false, true, false]);
	assert.deepEqual(out.map(t => t.z), [-12, -12, undefined, -12]);
	assert.deepEqual(out.map(t => t.messages), [0, 0, 1, 1]);
	assert.deepEqual(out.map(t => t.arrow === 'arrived'), [false, false, true, false]);
});

test('#3013: the arrow resumes beyond 45 yards but the chat line is once per death', () => {
	const out = run(`
height = nil -- no height at death: use the map
die()
move(41)
move(40)
move(45)
move(46)
move(41)
move(35)
Q.Death.Check()
ghost = false
stub.fire("PLAYER_UNGHOST")
die()
move(35)
`);
	assert.deepEqual(out.map(t => t.reached), [false, true, true, false, false, true, true]);
	assert.deepEqual(out.map(t => t.messages), [0, 1, 1, 1, 1, 1, 2]);
	assert.deepEqual(out.map(t => t.runs), [1, 1, 1, 1, 1, 1, 1]);
	assert.deepEqual(out.map(t => t.arrow === 'arrived'), out.map(t => t.reached));
});

test('#3013: a ghost-only goal takes priority and restoring the helper cannot repeat the arrival', () => {
	const out = run(`
local active = true
Polestar.Engine.GetStepIndex = function() return 1 end
Polestar.Engine.GetStepView = function()
	if active then
		return { status = "current", goals = {
			{ t = "turnin", status = "active", index = 1, npc = 9299, text = "Meet", map = 1429, x = 50, y = 50 },
		} }
	end
end
Polestar.Codex.IsLoaded = function() return true end
Polestar.Codex.Npc = function(id) if id == 9299 then return { ghostOnly = true } end end
die()
move(35, -12)
active = false
move(35, -12)
Polestar.Set("qol.deathHelper", false)
assert(not N.IsHeld())
Polestar.Set("qol.deathHelper", true)
move(35, -12)
`);
	assert.deepEqual(out.map(t => t.label), ['Meet', 'You can resurrect here', 'You can resurrect here']);
	assert.deepEqual(out.map(t => t.messages), [0, 1, 1]);
});

test('#3013: keep the faster Spirit Healer and never announce a nearby dungeon corpse', () => {
	const out = run(`
die()
Q.data.spiritHealers = { { 1415, 435, 600, 1429, 43.5, 60 } }
move(35, -12)
Q.data.spiritHealers = {}
inside = true
C.GetInstanceMapID = function() return 2974 end
Q.Death.EntranceOf = function() return 1429, 40, 60, "Blackmaw Hold", 166 end
die()
move(5, -12)
inside = false
move(5, -12)
`);
	assert.equal(out[0].label, 'Spirit Healer');
	assert.equal(out[2].label, 'Blackmaw Hold (your corpse is inside)');
	assert.equal(out[2].z, 166);
	assert.deepEqual(out.map(t => t.messages), [0, 0, 0]);
});

test('#3013: reaching the corpse stops planning even if a border would require a detour', () => {
	const out = run(`
local plans = 0
N.PlanRoute = function() plans = plans + 1 end
die()
move(85, -12)
local before = plans
move(35, -12)
N.travel.Replan()
emit({ before = before, after = plans, arrow = N.Sample() })
`);
	assert.ok(out[2].before > 0);
	assert.equal(out[2].after, out[2].before);
	assert.equal(out[2].arrow, 'arrived');
});

test('#3013: wait for all possible floors to be in range when the ghost floor is uncertain', () => {
	const out = run(`
die()
local floors
N.walk.Floors = function() return floors end
move(30)
floors = { -12, 72 }
move(30)
floors = { -12, -9 }
move(30)
`);
	assert.deepEqual(out.map(t => t.reached), [false, false, true]);
});
