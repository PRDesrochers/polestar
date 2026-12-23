'use strict';
// With Shortest Path Forever not installed (Nav/Handoff.lua engaged) and no addon following the target (Nav.Followed),
// the arrow's shouldShow no longer reads nav.spfHandoff or nav.arrowToFollower on every update. Late installs,
// followers and option changes still count at once (nothing is remembered). Real Polestar addon, stub world.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: ['Polestar'],
		login: true,
		script: `
local w, N = stub.world, Polestar.Nav
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.moveTo(1429, 48, 42, 12)
Polestar.Set("nav.navRouting", false)
local reads = { ["nav.spfYield"] = 0, ["nav.spfHandoff"] = 0, ["nav.arrowToFollower"] = 0 }
local get = Polestar.Get
Polestar.Get = function(key, ...)
	if reads[key] then reads[key] = reads[key] + 1 end
	return get(key, ...)
end
N.SetTarget(1429, 60, 60, "Goal A")
stub.advance(1)
local function spf()
	ShortestPathForever = { API = { version = 2, NavigateRoute = function() return true end, Cancel = function() end,
		Active = function() return false end, CurrentStop = function() return nil end, Ended = function() return nil end } }
end
${script}`,
	}).emitted[0];
}

test('no settings read per arrow update without the integration or a follower', () => {
	const out = run(`
reads["nav.spfYield"], reads["nav.spfHandoff"], reads["nav.arrowToFollower"] = 0, 0, 0
for _ = 1, 40 do w.moveTo(1429, 48 + _ * 0.01, 42, 12) stub.advance(0.05) end
emit({ yieldReads = reads["nav.spfYield"], spf = reads["nav.spfHandoff"], follower = reads["nav.arrowToFollower"], handed = N.HandedOff() })`);
	assert.equal(out.spf, 0);
	assert.equal(out.yieldReads, 0);
	assert.equal(out.follower, 0);
	assert.equal(out.handed, false);
});

test('Shortest Path Forever installed late, the option on or off: handed off at once, or not', () => {
	const out = run(`
local r = {}
r.before = N.HandedOff()
spf()
Polestar.Set("nav.spfHandoff", true)
r.on = N.HandedOff()
Polestar.Set("nav.spfHandoff", false)
r.off = N.HandedOff()
ShortestPathForever = nil
Polestar.Set("nav.spfHandoff", true)
r.gone = N.HandedOff()
emit(r)`);
	assert.equal(out.before, false);
	assert.equal(out.on, true);
	assert.equal(out.off, false);
	assert.equal(out.gone, false);
});

test('a follower that shows the target hides the arrow with nav.arrowToFollower; not without it, not once it is gone', () => {
	const out = run(`
local r = {}
local function vis() stub.advance(0.3) return N.arrow.frame:IsShown() end
r.alone = vis()
Polestar.Set("nav.arrowToFollower", true)
N.API.Follow("TestAddon", function() end, { shows = true })
r.followed = vis()
Polestar.Set("nav.arrowToFollower", false)
r.optionOff = vis()
Polestar.Set("nav.arrowToFollower", true)
N.API.Unfollow("TestAddon")
r.gone = vis()
emit(r)`);
	assert.equal(out.alone, true);
	assert.equal(out.followed, false, 'the follower shows the target');
	assert.equal(out.optionOff, true);
	assert.equal(out.gone, true);
});

test('removing a late integration stops its settings reads on the next update', () => {
	const out = run(`
local function reset()
	reads["nav.spfYield"], reads["nav.spfHandoff"], reads["nav.arrowToFollower"] = 0, 0, 0
end
Polestar.Set("nav.spfHandoff", false)
Polestar.Set("nav.arrowToFollower", true)
spf()
N.API.Follow("Observer", function() end, { shows = false })
reset()
stub.advance(.35)
local active = reads["nav.spfHandoff"] > 0 and reads["nav.arrowToFollower"] > 0
N.API.Unfollow("Observer")
ShortestPathForever = nil
reset()
stub.advance(.35)
N.handoff:Refresh()
emit({active, reads["nav.spfYield"], reads["nav.spfHandoff"], reads["nav.arrowToFollower"], N.arrow.frame:IsShown()})`);
	assert.deepEqual(out, [true, 0, 0, 0, true]);
});
