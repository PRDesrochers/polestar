'use strict';
// Transit.fitEpoch (Nav/Transit.lua) scored every observed phase offset against every other. It now counts the
// offsets in circular bins and scores a centre only when the bins round it could beat the best support so far. The
// epoch and support it returns are the ones the plain double loop gave: a seeded set of rides (wrap-around at the
// period's ends, ties, outliers, lifts, periods of 11 bins or fewer) is compared with a copy of the old function.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const OLD = `
local floor, huge = math.floor, math.huge
local function oldFit(route, samples)
	local period, offsets = route.period, {}
	local fit = route.fit or {}
	local agree = route.kind == "lift" and 2000 or 8000
	for _, sample in ipairs(samples) do
		for _, p in ipairs(sample.phases) do
			offsets[#offsets + 1] = { offset = (sample.now - p) % period, now = sample.now }
		end
	end
	local best, support = nil, 0
	for _, center in ipairs(offsets) do
		local members, sum, first, last = 0, 0, huge, -huge
		for _, other in ipairs(offsets) do
			local delta = (other.offset - center.offset + period / 2) % period - period / 2
			if delta <= agree / 2 and delta >= -agree / 2 then
				members, sum = members + 1, sum + delta
				if other.now < first then first = other.now end
				if other.now > last then last = other.now end
			end
		end
		if members > support and last - first >= (fit.span or 30000) then
			best, support = (center.offset + sum / members) % period, members
		end
	end
	if support < (fit.samples or 10) then return nil, support end
	return best, support
end
`;

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Nav/Transit.lua'] }],
		script: `${OLD}
local T = Polestar.Transit
local seed = 4242
local function rnd(n) seed = (seed * 1103515245 + 12345) % 2147483648 return seed % n end
${script}`,
	}).emitted[0];
}

test('fitEpoch returns the epoch and support of the plain double loop', () => {
	const out = run(`
local periods = { 7000, 11000, 11999, 12000, 13000, 45000, 60000, 158000, 240000 }
local same, cases, fitted, wrapped = 0, 0, 0, 0
local bad
for n = 1, 4000 do
	local period = periods[1 + rnd(#periods)]
	local lift = n % 5 == 0
	local route = { period = period, kind = lift and "lift" or "boat" }
	if n % 7 == 0 then route.fit = { span = 5000, samples = 4 } end
	local epoch = rnd(period)
	if n % 3 == 0 then epoch = rnd(2) == 0 and rnd(300) or period - 1 - rnd(300) end -- on the wrap
	local noise = lift and 600 or 3000
	local samples = {}
	for i = 1, 1 + rnd(40) do
		local now = 1000000 + i * (200 + rnd(3000)) * (n % 4 == 0 and 1 or 10)
		local phases = {}
		for j = 1, 1 + rnd(3) do
			local p
			local kind = rnd(10)
			if kind < 6 then p = (now - epoch + rnd(noise * 2) - noise) % period
			elseif kind < 7 then p = (now - epoch) % period -- an exact copy: ties
			else p = rnd(period) end
			phases[#phases + 1] = p
		end
		samples[#samples + 1] = { now = now, phases = phases }
	end
	local a, sa = T.fitEpoch(route, samples)
	local b, sb = oldFit(route, samples)
	cases = cases + 1
	if a == b and sa == sb then same = same + 1 elseif not bad then bad = { n = n, a = a, b = b, sa = sa, sb = sb } end
	if b then fitted = fitted + 1 end
end
emit({ same = same, cases = cases, fitted = fitted, bad = bad })`);
	assert.equal(out.same, out.cases, JSON.stringify(out.bad));
	assert.equal(out.cases, 4000);
	assert.ok(out.fitted > 800, `${out.fitted} cases found an epoch`);
});

test('a long ride of 460 offsets is fitted in a fraction of the old work', () => {
	const out = run(`
local route = { period = 158000, kind = "tram" }
local samples = {}
for i = 1, 230 do
	local now = 1000000 + i * 1000
	samples[#samples + 1] = { now = now, phases = { (now - 5000 + rnd(600)) % 158000, (now - 91000 + rnd(600)) % 158000 } }
end
local function cost(f)
	local ops = 0
	debug.sethook(function() ops = ops + 1 end, "", 1000)
	local a, s = f(route, samples)
	debug.sethook()
	return ops, a, s
end
local oldOps, oa, os = cost(oldFit)
local newOps, na, ns = cost(T.fitEpoch)
emit({ oldOps = oldOps, newOps = newOps, same = oa == na and os == ns, support = ns })`);
	assert.ok(out.same);
	assert.ok(out.support > 100, `${out.support} agree`);
	assert.ok(out.newOps * 2 < out.oldOps, `${out.newOps} against ${out.oldOps} thousand instructions`);
});

test('circular bounds keep the first eligible tie, exact endpoints, span and floating-point sum order', () => {
	const out = run(`
local cases = 0
local function check(route, samples)
	local a, sa = T.fitEpoch(route, samples)
	local b, sb = oldFit(route, samples)
	cases = cases + 1
	-- Exact Lua numbers, including the sign of zero, before any JSON rounding.
	assert(a == b and sa == sb and (not a or 1/a == 1/b), "ride " .. cases)
	return a, sa
end
for _, kind in ipairs({"lift", "boat"}) do
	local bin = kind == "lift" and 250 or 1000
	local r = 4*bin
	for _, period in ipairs({11*bin, 12*bin-0.125, 12*bin, 13*bin+0.125, 37*bin, 158000}) do
		local route = {period=period,kind=kind,fit={samples=1,span=0}}
		local function sample(t, offset)
			return {now=t, phases={(t-offset)%period}}
		end
		-- Every ordered four-offset tuple from this set. Padding with exact
		-- copies keeps even the shortest ride in the binned path when possible.
		local edge = {0, 0.125, bin, r-0.125, r, r+0.125, period-r, period-0.125}
		for _,a in ipairs(edge) do for _,b in ipairs(edge) do
			for _,c in ipairs(edge) do for _,d in ipairs(edge) do
				local s = {}
				for i,v in ipairs({a,b,c,d}) do
					for j=1,3 do s[#s+1]=sample(1000*i+j,v) end
				end
				check(route,s)
			end end
		end end
		-- Equal support on opposite sides, both input orders. A larger
		-- cluster fails span by one tick, then qualifies at exactly span.
		for _, first in ipairs({0,period/2}) do
			local second = (first+period/2)%period
			local s = {}
			route.fit = {samples=6,span=30000}
			for i=0,5 do s[#s+1]=sample(i*6000,first) end
			for i=0,5 do s[#s+1]=sample(i*6000,second) end
			local epoch,support=check(route,s)
			assert(epoch == first and support == 6)
			s[6],s[13] = sample(29999,first),sample(0,first)
			assert(check(route,s)==second)
			s[6] = sample(30000,first)
			assert(check(route,s)==first)
			route.fit.samples=8
			assert(check(route,s)==nil)
		end
		route.fit = {samples=1,span=0}
		for i=1,64 do
			local s={}
			for j=1,24 do
				local offset = ((j%4)*r + (i*0.1+j/7)*1e-8 + period - bin) % period
				s[j]=sample(j*0.1,offset)
			end
			check(route,s)
		end
	end
end
emit(cases)`);
	assert.equal(out, 12 * (8 ** 4 + 8 + 64));
});

test('a sparse ride needs space proportional to its observations even with a long period', () => {
	const out = run(`
local route = {period=100000000,kind="lift",fit={samples=1,span=0}}
local samples = {{now=0,phases={0,1,2}}, {now=30000,phases={30000,30001,30002}}}
local expected, support = oldFit(route, samples)
collectgarbage("collect")
collectgarbage("stop")
local start = collectgarbage("count")
local a, n = T.fitEpoch(route, samples)
local kb = collectgarbage("count") - start
collectgarbage("restart")
emit({same=a==expected and n==support,kb=kb})`);
	assert.ok(out.same);
	assert.ok(out.kb < 16, `${out.kb} KiB for six offsets`);
});
