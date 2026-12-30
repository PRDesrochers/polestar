'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runAddon, tocFiles } = require('./helpers/lua');

function funnel(script) {
	// tocFiles names a path with the platform's separator (a backslash on Windows): the filter reads it with slashes.
	const files = tocFiles('Polestar_Nav').filter((f) => /Nav3D\/(Scratch|TileStore|Spatial|Raycast|Funnel)\.lua$/.test(f.replace(/\\/g, '/')));
	return runAddon({
		script: `
			local ns = __load("Polestar_Nav", {${files.map(f => JSON.stringify(f)).join(',')}})
			local R, S = ns.Nav3DRaycast, ns.Nav3DSpatial
			local st = { map = 0, D = {}, tiles = {} }
			local opts = { profile = "Alliance", style = "balanced", walkLevel = 30 }
			local function pt(x, y, z) return { x=x, y=y, z=z or 0 } end
			local function bend() return {pt(0,0), pt(10,6), pt(20,0)} end
			local function finish(p)
				ns.Nav3DFunnel.Finalize(st, p, opts)
				return #p
			end
			S.UpperCoverInfo = function() return false, 0 end
			S.SurfaceHeight = function(_, x, y, z) return z end
			R.Sight = function(_, x, y, z, X, Y, Z, prof, walls, visit)
				if visit then visit(1,1,0) end
				return true
			end
			R.FinalDrySight = function() return true end
			R.SightClear = function() return true end
			${script}
		`,
	}).emitted[0];
}

test('clear micro-reversals and shallow bends tighten, including on a steady hill', () => {
	assert.deepEqual(funnel(`
		local spike = {pt(0,0), pt(24,0), pt(22.75,-.82)}
		local hill = {pt(0,0,0), pt(15,2,6), pt(30,0,12)}
		local gentle = {pt(0,0), pt(15,1), pt(30,0)}
		R.SightClear = function() return false end
		emit({finish(spike), finish(hill), finish(gentle)})
	`), [2, 2, 3]);
});

test('both sides of an action, water, cover and indoor mouths survive even a tiny reversal', () => {
	assert.deepEqual(funnel(`
		local out = {}
		for _, cls in ipairs({2,3,4,5,6,7}) do
			for i=1,3 do
				local p = {pt(0,0), pt(12,0), pt(10,0)}
				p[i].cls = cls
				out[#out+1] = finish(p)
			end
		end
		for _, key in ipairs({"boarding", "rideFrom", "covered", "chokepoint"}) do
			local p = bend()
			p[2][key] = true
			out[#out+1] = finish(p)
		end
		emit(out)
	`), Array(22).fill(3));
});

test('no shortcut over a crest, a steep pitch, missing ground or a blocked ray', () => {
	assert.deepEqual(funnel(`
		local p = bend()
		p[2].z = 2.1
		local crest = finish(p)
		local steep = finish({pt(0,0),pt(2,1,3),pt(4,0,6)})
		S.SurfaceHeight = function(_,x,y,z) if y == 0 then return z + 2.1 end return z end
		local mid = finish(bend())
		S.SurfaceHeight = function(_,x,y,z) if y == 0 then return z + 1.6 end return z end
		local spike = finish({pt(0,0),pt(12,0),pt(10,0)})
		S.SurfaceHeight = function() return nil end
		local missing = finish(bend())
		S.SurfaceHeight = function(_,x,y,z) return z end
		R.FinalDrySight = function() return false end
		emit({crest, steep, mid, spike, missing, finish(bend())})
	`), [3, 3, 3, 3, 3, 3]);
});

test('keep a bend round a cut, an enemy guard or an active danger area', () => {
	assert.deepEqual(funnel(`
		st.D.cuts = {{10,-1,10,1,-1,1,true}}
		local cut = finish(bend())
		st.D.cuts = nil
		st.guards = {{10,0,1,"Horde"}}
		local guard = finish(bend())
		st.guards = nil
		Polestar = {Nav = {danger = {Blocked = function() return true end}}}
		emit({cut, guard, finish(bend())})
	`), [3, 3, 3]);
});

test('long approaches keep the aim moving forward and retain both ends of each action', () => {
	const { emitted } = runAddon({
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Nav/Nav.lua', 'Nav/Follow.lua'] }],
		script: `
			local F = Polestar.Nav.follow
			local xs, ys, zs, left, s = {0,64,128}, {0,0,0}, {0,0,0}, {128,64,0}, {}
			F.Reset(s)
			F.Mark(xs, ys, zs, left, 3, s)
			local last = 0
			for x=0,128 do
				local aim = F.Step(xs, ys, zs, left, 3, s, x, 0)
				if not aim then assert(s.idx == 4 and x == 123) break end
				assert(aim >= last and aim >= x)
				last = aim
			end
			for _,move in ipairs({3,4,6,7}) do
				local x = {0,60,64,68,72,128}
				local n = F.Smooth(x, {0,0,0,0,0,0}, {0,0,0,0,0,0}, 6, function() return true end, true, {[3]=move}, 1)
				emit({n,x[2],x[3]})
			end
		`,
	});
	assert.deepEqual(emitted, Array(4).fill([4,64,68]));
});

test('city streets and nearby guards or cuts require the full wall margin', () => {
	assert.deepEqual(funnel(`
		local calls = 0
		R.SightClear = function(_,x,y,z,X,Y,Z,prof,walls,margin)
			assert(walls and margin == 1.6)
			calls = calls + 1
			return false
		end
		st.guards = {{10,2,1,"Horde"}}
		local guard = finish(bend())
		st.guards = nil
		st.cuts = {[1] = {}}
		local cut = finish(bend())
		st.cuts = nil
		S.UpperCoverInfo = function() return false, 5 end
		emit({guard, cut, finish(bend()), calls})
	`), [3, 3, 3, 3]);
});

test('reject a hidden indoor crossing and retain a cost boundary even with clear sight', () => {
	assert.deepEqual(funnel(`
		local p = bend()
		p[2]._snell = true
		local boundary = finish(p)
		R.Sight = function(_,x,y,z,X,Y,Z,prof,walls,visit)
			if visit then visit(1,1,0) visit(1,2,4) visit(1,3,0) end
			return true
		end
		emit({boundary, finish(bend())})
	`), [3, 3]);
});

test('a level-banded disc between samples blocks the chord only while active', () => {
	assert.deepEqual(funnel(`
		-- A one-yard radius at (5,0,0), up to level 30.
		st.origWx, st.origWy = 0, 0
		st.hazBlob = string.char(10,0,0,0,0,0,1,30,15,0)
		st.hazHead, st.hazRec, st.hazNext = {[1]=1}, {1}, {0}
		local active = finish(bend())
		opts.walkLevel = 31
		emit({active, finish(bend())})
	`), [3, 2]);
});

test('shortening a walk to the shore cannot introduce a hairpin', () => {
	assert.equal(funnel(`
		local p = {pt(0,0), pt(9,8), pt(10,0), pt(7,0)}
		p[4].cls = 2
		emit(finish(p))
	`), 4);
});

test('the shipped Eastern Kingdoms mesh distinguishes a clear zigzag from blocked and steep reversals', () => {
	const files = tocFiles('Polestar_Nav').map(f => JSON.stringify(f)).join(',');
	const { emitted } = runAddon({
		stubs: ['stub_encoding.lua', 'stub_packs.lua'],
		before: `stub.packs.Polestar_Nav_EK = {${tocFiles('Polestar_Nav_EK').map(f => JSON.stringify(f)).join(',')}}`,
		script: `
			local ns = __load("Polestar_Nav", {${files}})
			local store = ns.Nav3DTileStore
			local function pt(x,y,z) return {map=0,x=x,y=y,z=z} end
			local function walk(p, faction)
				for _,q in ipairs(p) do assert(store.Prefetch(0,q.x,q.y)) end
				local opts = {profile=faction or "Alliance", style="fastest"}
				ns.Nav3DFunnel.Finalize(store.State(0), p, opts)
				emit(#p)
			end
			walk({
				pt(-5597.83216909,-506.375166477,401.10958154),
				pt(-5597.33335502,-505.034796531,400.842026077),
				pt(-5596.78269792,-507.423511719,401.374035645),
			})
			walk({
				pt(-499.758697917,-3889.62084505,231.025690755),
				pt(-509.757066544,-3893.33284505,231.210412769),
				pt(-506.8432563,-3891.16,229.649690755),
			})
			walk({
				pt(-12324.27012,-921.744733711,57.7242174164),
				pt(-12325.5666979,-922.634178385,56.5396395467),
				pt(-12324.8029113,-921.544934029,55.6680750714),
			}, "Horde")
			local road = pt(-8207.95740503,-2559.99951172,132.61159742)
			local approach = pt(-8184.39515413,-2559.58240906,136.962931203)
			local ground = pt(-8206.70617512,-2560.81644474,132.71845857)
			walk({approach, road, ground})
			road._snell = true
			walk({approach, road, ground, pt(-8234.33422569,-2564.61225414,133.984471138)})
		`,
	});
	assert.deepEqual(emitted, [2, 3, 3, 2, 4]);
});

test('two small shortcuts cannot add up to a line through an earlier crest', () => {
	assert.equal(funnel(`
		local p = {pt(0,0), pt(10,2,2), pt(20,0,1), pt(30,4,-1)}
		emit(finish(p))
	`), 3);
});

test('a removed spike cannot transfer a smaller hairpin to either neighbour', () => {
	assert.deepEqual(funnel(`
		-- Removing the 144 degree turn creates a 127 degree turn at the origin.
		-- Reverse the walk to exercise the other end of the shortcut.
		local incoming = {pt(6,8), pt(0,0), pt(12,-2), pt(10,0)}
		local outgoing = {pt(10,0), pt(12,-2), pt(0,0), pt(6,8)}
		incoming[1].cls, outgoing[4].cls = 2, 2
		emit({finish(incoming), finish(outgoing)})
	`), [4, 4]);
});

test('same-floor reversals retain the short edge and sight limits even without dry clearance', () => {
	assert.deepEqual(funnel(`
		R.FinalDrySight = function() return false end
		R.SightClear = function() return false end
		local function reversal(d)
			return finish({pt(0,0), pt(20,0), pt(20-d,0)})
		end
		local visible, far = reversal(12), reversal(13)
		R.Sight = function() return false end
		emit({visible, far, reversal(2.9), reversal(3.1)})
	`), [2, 3, 2, 3]);
});

test('a wide shortcut cannot skip a walk action or a covered transition', () => {
	assert.deepEqual(funnel(`
		local counts = {}
		for _,key in ipairs({"rideFrom","boarding","covered","detail","chokepoint"}) do
			local p = {pt(0,0), pt(0,30), pt(8,30), pt(8,0)}
			p[2][key] = true
			counts[#counts+1] = finish(p)
		end
		for _,cls in ipairs({4,6,7}) do
			local p = {pt(0,0), pt(0,30), pt(8,30), pt(8,0)}
			p[3].cls = cls
			counts[#counts+1] = finish(p)
		end
		emit(counts)
	`), Array(8).fill(4));
});

test('the clear crossing at the Vilebranch camp still skips the whole detour', () => {
	const files = tocFiles('Polestar_Nav').map(f => JSON.stringify(f)).join(',');
	const { emitted } = runAddon({
		stubs: ['stub_encoding.lua', 'stub_packs.lua'],
		before: `stub.packs.Polestar_Nav_EK = {${tocFiles('Polestar_Nav_EK').map(f => JSON.stringify(f)).join(',')}}`,
		script: `
			local ns = __load("Polestar_Nav", {${files}})
			local store = ns.Nav3DTileStore
			local function pt(x,y,z)
				assert(store.Prefetch(0,x,y))
				return {map=0,x=x,y=y,z=z}
			end
			local p = {
				pt(-106.665364583,-4245.94384132,120.909052708),
				pt(-111.352359032,-4267.15954622,119.527818177),
				pt(-116.635818906,-4291.075155,125.27686785),
				pt(-122.324642094,-4312.40015646,128.973827926),
				pt(-128.199260116,-4290.97572077,124.343729562),
				pt(-134.073878139,-4269.55128508,118.630916107),
				pt(-141.266801233,-4243.31905727,118.900690857),
			}
			local first, last, job = p[1], p[#p], {}
			local opts = {profile="Alliance", style="balanced", walkLevel=46}
			ns.Nav3DFunnel.Finalize(store.State(0), p, opts, job)
			emit({#p, p[1] == first, p[#p] == last, job.yards < 35})
		`,
	});
	assert.deepEqual(emitted, [[2, true, true, true]]);
});

test('a shortcut may improve an existing sharp neighbour', () => {
	assert.equal(funnel(`
		local p = {pt(6,8), pt(0,0), pt(12,2), pt(10,0)}
		p[1].cls = 2
		emit(finish(p))
	`), 3);
});

test('trimming a blocked hairpin shortens both approaches and keeps the endpoints', () => {
	assert.deepEqual(funnel(`
		local left, right = pt(-10,0), pt(-8,5)
		local p = {left, pt(0,0), right}
		-- Only the short crossing near the tip has room for a dry walk.
		R.FinalDrySight = function(_,x,y,z,X) return x > -7 and X > -7 end
		local job = {}
		ns.Nav3DFunnel.Finalize(st, p, opts, job)
		emit({#p, p[1] == left, p[#p] == right, job.yards < 10 + math.sqrt(89)})
	`), [4, true, true, true]);
});
