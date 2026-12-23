'use strict';
// One arrow tick (Nav/Arrow.lua: stillState, then Nav.Sample on the same synchronous call) asked the client for
// the instance, the taxi and the indoor state twice or more. stillState now hands the answers it just read down the
// call (Nav.Sample's `fresh`, `inside`), and Walk hands the height it read on to startZ. Every other caller of
// Nav.Sample reads for itself. Real Polestar addon, stub world.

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
function GetUnitSpeed() return 7, 7, 7, 4.7 end
-- Client calls made from Polestar's code, by name.
local calls = { IsInInstance = 0, UnitOnTaxi = 0, IsIndoors = 0, UnitPosition = 0 }
local indoorsAnswer, instanceAnswer, taxiAnswer = false, false, false
local function count(name, answer)
	local real = _G[name]
	_G[name] = function(...)
		calls[name] = calls[name] + 1
		if answer then local a = answer() if a ~= "real" then return a end end
		if real then return real(...) end
	end
end
count("IsInInstance", function() return instanceAnswer end)
count("UnitOnTaxi", function() return taxiAnswer end)
count("IsIndoors", function() return indoorsAnswer end)
count("UnitPosition")
N.SetTarget(1429, 60, 60, "Goal A")
stub.advance(3)
local function walk(frames)
	for _, k in ipairs({ "IsInInstance", "UnitOnTaxi", "IsIndoors", "UnitPosition" }) do calls[k] = 0 end
	local x = 48
	for _ = 1, frames do
		x = x + 0.01
		w.moveTo(1429, x, 42, 12)
		stub.advance(0.05)
	end
end
${script}`,
	}).emitted[0];
}

test('walking, one arrow tick reads the instance, the taxi and the indoor state once', () => {
	const out = run(`
walk(40)
emit({ inst = calls.IsInInstance, taxi = calls.UnitOnTaxi, indoors = calls.IsIndoors })`);
	// (40 frames, about 40 ticks; before: 88, 88 and 140 reads)
	assert.ok(out.inst >= 30 && out.inst <= 55, `${out.inst} IsInInstance`);
	assert.ok(out.taxi >= 30 && out.taxi <= 55, `${out.taxi} UnitOnTaxi`);
	assert.ok(out.indoors >= 30 && out.indoors <= 70, `${out.indoors} IsIndoors`);
});

test('a sample with what stillState read gives what a sample that reads for itself gives', () => {
	const out = run(`
local results = {}
local real = _G.IsIndoors
for _, mode in ipairs({ "outdoors", "indoors", "unknown" }) do
	if mode == "unknown" then _G.IsIndoors = nil else _G.IsIndoors = real; indoorsAnswer = mode == "indoors" end
	for _, goal in ipairs({ { 60, 60 }, { 48.02, 42 } }) do
		N.SetTarget(1429, goal[1], goal[2], "Goal")
		stub.advance(0.3)
		local ux, uy, _, uc = UnitPosition("player")
		local inRaw = Polestar.Compat.IsIndoors()
		local function pack(...) return { n = select("#", ...), ... } end
		local a = pack(N.Sample(ux, uy, uc, false))
		local b = pack(N.Sample(ux, uy, uc, false, inRaw, true))
		local same = a.n == b.n
		for i = 1, a.n do if a[i] ~= b[i] then same = false end end
		results[#results + 1] = { mode = mode, goal = goal[1], same = same, state = a[1], fresh = b[1] }
	end
end
_G.IsIndoors = real
emit(results)`);
	assert.equal(out.length, 6);
	assert.ok(out.some((r) => r.state === 'travel' || r.state === 'routing' || r.state === 'arrived'), 'a real state was compared: ' + out.map((r) => r.state));
	for (const r of out) assert.ok(r.same, `${r.mode}, goal ${r.goal}: ${r.state} against ${r.fresh}`);
});

test('in an instance or on a taxi a sample that reads for itself still says so', () => {
	const out = run(`
instanceAnswer = true
local a = N.Sample()
instanceAnswer = false
taxiAnswer = true
local b = N.Sample()
emit({ a = a, b = b })`);
	assert.equal(out.a, 'instance');
	assert.equal(out.b, 'taxi');
});

test('Walk.Aim reads the height once when its floor check was just made', () => {
	const out = run(`
N.Path = {
	Available = function() return true end,
	Resident = function() return true end,
	SurfacesAt = function(c, x, y, o) o[1], o[-1] = 12, 0 return 1 end,
	ReleaseSurfaces = function() end,
	Find = function(c, from, to, cb)
		local job = {}
		Polestar.After(0.15, function()
			if job.cancelled then return end
			cb({ { x = from.x, y = from.y, z = 12 }, { x = to.x, y = to.y, z = 12 } }, 1500, { yards = 1500, walkChecked = true })
		end)
		return job
	end,
	FindCoarse = function(c, from, to, cb)
		local job = {}
		Polestar.After(0.05, function() if not job.cancelled then cb(nil, "cluster", {}) end end)
		return job
	end,
	FindMany = function(c, from, pts, cb)
		local job = {}
		Polestar.After(0.3, function()
			if job.cancelled then return end
			local costs, yards = {}, {}
			for i = 1, #pts do costs[i], yards[i] = 1500, 1500 end
			cb(costs, nil, { yards = yards, walkChecked = true })
		end)
		return job
	end,
	Cancel = function(j) j.cancelled = true end,
	Wake = function() end,
	Sight = function() return true end,
}
Polestar.Set("nav.navRouting", true)
N.SetTarget(1429, 70, 70, "Goal B")
stub.advance(1)
local fromWalk = 0
local up = UnitPosition
UnitPosition = function(...)
	local seen = 0 -- (the second frame in Walk.lua: playerZ's caller)
	for level = 2, 8 do
		local info = debug.getinfo(level, "S")
		if info and info.source:find("Walk.lua", 1, true) then
			seen = seen + 1
			if seen == 2 then fromWalk = fromWalk + 1 break end
		end
	end
	return up(...)
end
local x = 48
for _ = 1, 60 do
	x = x + 0.01
	w.moveTo(1429, x, 42, 12)
	stub.advance(0.05)
end
emit({ fromWalk = fromWalk })`);
	// (60 frames; before: 107 reads from Walk)
	assert.ok(out.fromWalk <= 70, `${out.fromWalk} height reads in Walk`);
});

test('at rest, each transition between outdoors, unknown and indoors wakes the arrow', () => {
	const out = run(`
local samples, sample = {}, N.Sample
N.Sample = function(x, y, c, f, inside, fresh)
	if fresh then samples[#samples+1] = tostring(inside) end
	return sample(x, y, c, f, inside, fresh)
end
for _, v in ipairs({"unknown", false, true, "unknown", false}) do
	indoorsAnswer = v
	if v == "unknown" then indoorsAnswer = {} end
	issecretvalue = function(value) return type(value) == "table" and value == indoorsAnswer end
	stub.advance(.35)
end
emit(samples)`);
	assert.deepEqual(out, ['nil', 'false', 'true', 'nil', 'false']);
});

test('missing, restricted and secret indoor readings never open a trail across an unknown floor', () => {
	const out = run(`
local W = N.walk
local captured, secret = {}, {}
issecretvalue = function(v) return v == secret end
Polestar.Set("nav.navRouting", true)
N.Path = {
	Find = function() end,
	SetTrail = function(_, points) if points then captured = points end end,
}
local function step(x, read)
	IsIndoors = read
	W.Aim(1, x, 0, 1, x+100, 0)
end
step(0, function() return false end)
step(10, nil)
step(20, function() return secret end)
step(30, function() error("restricted") end)
step(40, function() return true end)
-- An unknown answer from this tick cannot be replaced by a later outdoor answer.
IsIndoors = function() return false end
W.Aim(1, 50, 0, 1, 150, 0, false, nil, nil, nil, nil, true)
step(60, IsIndoors)
emit(captured)`);
	assert.deepEqual(out, [0, 0, false, 60, 0, false]);
});

test('a restricted position, instance, taxi or falling API cannot interrupt a sample', () => {
	const out = run(`
local secret, answers = {}, {}
issecretvalue = function(v) return v == secret end
for _, read in ipairs({function() error("restricted") end, function() return secret end}) do
	UnitPosition, IsInInstance, UnitOnTaxi, IsFalling, IsIndoors = read, read, read, read, read
	local ok, state = pcall(N.Sample)
	answers[#answers+1] = {ok, state, Polestar.Compat.IsIndoors() == nil}
end
emit(answers)`);
	assert.deepEqual(out, [[true, 'travel', true], [true, 'travel', true]]);
});

test('a fresh unknown reading uses the map without asking again or taking the outdoor shortcut', () => {
	const out = run(`
local x, y, _, c = UnitPosition("player")
N.Sample(x, y, c, false, false, true)
local expected, d = N.Sample()
calls.IsIndoors = 0
local state, dist = N.Sample(x+1000, y, c, false, nil, true)
emit({expected == state, d == dist, calls.IsIndoors})`);
	assert.deepEqual(out, [true, true, 0]);
});
