'use strict';
// World map pins while the map zooms (Nav/Pins.lua rescaleWorld): every pin is placed again on every zoom
// frame, and pins of one size, footprint and grow share the scale and hit inset (worked out once per frame).
// Geometry is checked against the formulas as they were before: scale k = Pins.WorldScale, the pin's
// screen scale k * pin scale / canvas scale, the mouse taking its footprint or 20 px, centre at its percent.
// Runs the real Core/Init.lua + Nav/Nav.xml against tests/lua/stub_nav.lua.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function run(script) {
	return runAddon({
		stubs: ['stub_nav.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Nav/Nav.xml'] }],
		login: true,
		script: `local N, nav, P = Polestar.Nav, stub.nav, Polestar.Pins
local map = WorldMapFrame
-- Many pins: sizes, caps (grow), focus and dim, with and without a medallion, two layers.
local A, B = {}, {}
local sizes, grows, states = { 8, 10, 16, 16, 24, 40 }, { false, false, 1.5, 0.6 }, { false, "focus", "dim", false }
for i = 1, 90 do
	local p = { map = 9000, x = 3 + (i * 37) % 94, y = 3 + (i * 53) % 94, icon = "map:quest",
		size = sizes[i % #sizes + 1], grow = grows[i % #grows + 1] or nil, state = states[i % #states + 1] or nil,
		medal = i % 5 ~= 0, color = { 1, 1, 1, 1 }, tooltip = "pin " .. i }
	if i % 2 == 0 then A[#A + 1] = p else B[#B + 1] = p end
end
P.SetLayer("zoom.a", A, { scale = 1 })
P.SetLayer("zoom.b", B, { scale = 1.4 })
nav.showWorldMap(9000)
local function setView(z, s, ps)
	map.ScrollContainer.zoomPercent, map.ScrollContainer.currentScale, map.globalPinScale = z, s, ps
	stub.runMapFrame(map, 0)
end
-- What every pin shows: centre, size and mouse box in canvas units, from the frame's own state.
local function geometry()
	local out = {}
	for i, f in ipairs(P.GetWorldFrames("pins")) do
		local s = f:GetScale()
		local p = f.points[1]
		local l, r, t, b = f:GetHitRectInsets()
		assert(l == r and r == t and t == b, "symmetric hit box")
		out[i] = { n = #f.points, cx = p.x * s, cy = p.y * s, size = f:GetWidth() * s, hit = (f:GetWidth() - l - r) * s,
			scale = s, x = f.data.x, y = f.data.y, foot = f.footPx, sizePx = f.sizePx, grow = f.grow }
	end
	return out
end
local function expected(g, z, s, ps)
	local k = math.min(0.7 + 0.2 * z, 28 * Polestar.Get("nav.worldIconSize") * g.grow / g.foot)
	local sc = k * ps / s
	local hit = math.max(g.sizePx, g.foot, 20 / k)
	return { scale = sc, cx = map.Child.width * g.x / 100, cy = -map.Child.height * g.y / 100,
		size = g.sizePx * sc, hit = hit * sc }
end
${script}`,
	}).emitted[0];
}

test('every pin keeps its centre, size and mouse box over many zoom positions', () => {
	const out = run(`
		local worst = { cx = 0, cy = 0, size = 0, hit = 0, scale = 0 }
		local checked, kinds = 0, {}
		for step = 0, 60 do
			local z = step / 60
			local s, ps = 1 + z * 2.5, 1 + (step % 7) * 0.05
			setView(z, s, ps)
			for _, g in ipairs(geometry()) do
				local e = expected(g, z, s, ps)
				assert(g.n == 1, "one anchor")
				for k in pairs(worst) do worst[k] = math.max(worst[k], math.abs(g[k] - e[k])) end
				kinds[g.sizePx .. "/" .. g.foot .. "/" .. tostring(g.grow)] = true
				checked = checked + 1
			end
		end
		local n = 0
		for _ in pairs(kinds) do n = n + 1 end
		emit({ worst = worst, checked = checked, kinds = n, pins = #P.GetWorldFrames("pins") })`);
	assert.equal(out.pins, 90);
	assert.ok(out.kinds >= 8, 'several distinct sizes, caps and focus');
	assert.equal(out.checked, 90 * 61);
	for (const k of ['cx', 'cy', 'size', 'hit', 'scale']) assert.ok(out.worst[k] < 1e-6, `${k} drifts by ${out.worst[k]}`);
});

test('direct canvas zoom and global pin scale changes each refresh the mouse box', () => {
	const out = run(`
		local sc = map.ScrollContainer
		sc.GetScaleForMinZoom = function() return 1 end
		sc.GetScaleForMaxZoom = function() return 3 end
		map.Child:SetScale(2)
		for _, ps in ipairs({ 1, 1.4, 0.8 }) do
			setView(0, 1, ps) -- the scroll container still reports the old zoom
			local pins = geometry()
			assert(#pins == 90)
			for _, g in ipairs(pins) do
				local e = expected(g, 0.5, 2, ps)
				assert(math.abs(g.hit - e.hit) < 1e-6 and math.abs(g.size - e.size) < 1e-6)
			end
		end
		emit(#stub.mapWrites)`);
	assert.equal(out, 0);
});

test('a changed icon size is read again at the next zoom frame', () => {
	const out = run(`
		setView(0.5, 2, 1)
		local before = geometry()
		Polestar.Set("nav.worldIconSize", 1.5)
		setView(0.6, 2, 1.2)
		local after = geometry()
		local bad, moved = 0, 0
		for i, g in ipairs(after) do
			local e = expected(g, 0.6, 2, 1.2)
			if math.abs(g.scale - e.scale) > 1e-9 or math.abs(g.hit - e.hit) > 1e-6 then bad = bad + 1 end
			if g.sizePx ~= before[i].sizePx then moved = moved + 1 end
		end
		emit({ bad = bad, moved = moved })`);
	assert.equal(out.bad, 0);
	assert.ok(out.moved > 0, 'the icon size changed the pins');
});

test('a zoom frame works out the scale once per distinct size, not once per pin', () => {
	const out = run(`
		setView(0.2, 1, 1)
		local calls = 0
		local orig = P.WorldScale
		P.WorldScale = function(f, z) calls = calls + 1; return orig(f, z) end
		local frames = P.GetWorldFrames("pins")
		local groups = {}
		for _, f in ipairs(frames) do groups[f.sizePx .. "/" .. f.footPx .. "/" .. tostring(f.grow)] = true end
		local n = 0
		for _ in pairs(groups) do n = n + 1 end
		for i = 1, 20 do setView(0.2 + i / 40, 1 + i / 10, 1) end
		P.WorldScale = orig
		emit({ perFrame = calls / 20, groups = n, pins = #frames })`);
	assert.equal(out.pins, 90);
	assert.ok(out.groups < 40, 'pins share sizes');
	assert.ok(out.perFrame <= out.groups, `${out.perFrame} scale calculations a frame for ${out.groups} sizes`);
});

test('no pin is skipped on a zoom frame: each is moved and scaled on every frame', () => {
	const out = run(`
		setView(0.2, 1, 1)
		local frames = P.GetWorldFrames("pins")
		local sets, scales = 0, 0
		for _, f in ipairs(frames) do
			local set, sc = f.SetPoint, f.SetScale
			f.SetPoint = function(...) sets = sets + 1; return set(...) end
			f.SetScale = function(...) scales = scales + 1; return sc(...) end
		end
		for i = 1, 10 do setView(0.2 + i / 20, 1, 1) end
		emit({ sets = sets, scales = scales, pins = #frames })`);
	assert.equal(out.sets, out.pins * 10);
	assert.equal(out.scales, out.pins * 10);
});
