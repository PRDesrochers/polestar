'use strict';
// World map area hulls (Nav/Pins.lua layoutHull): a hull is laid out again when the zoom changes its rim
// width by more than a quarter, or on a redraw. The cleaned polygon and its normals are kept per frame, so
// a rim-only change works out the inset and vertex offsets only; a hull with the same points, canvas size,
// place, colour and rim is not laid out again. What shows must equal a
// from-scratch layout (every frame's cache dropped and every pin drawn anew) after each step.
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
local FRESH = false
local ncalls = { offset = 0, color = 0 }
do
	local so, sc = stub.Methods.SetVertexOffset, stub.Methods.SetVertexColor
	stub.Methods.SetVertexOffset = function(...) ncalls.offset = ncalls.offset + 1; return so(...) end
	stub.Methods.SetVertexColor = function(...) ncalls.color = ncalls.color + 1; return sc(...) end
end
-- Hulls in world yards (wx, wy pairs) around map points: convex, both windings, a duplicate point, a sliver.
local function ring(cx, cy, r, n, ccw, skew)
	local t = {}
	for i = 1, n do
		local a = (i - 1) / n * 2 * math.pi * (ccw and 1 or -1)
		t[#t + 1], t[#t + 2] = cx + r * math.cos(a) * (skew or 1), cy + r * math.sin(a)
	end
	return t
end
local function pinOf(i, hull, color)
	local m, x, y = nav.mapPoint(hull[1], hull[2])
	return { map = m, x = x, y = y, hull = hull, color = color, tooltip = "hull " .. i, onClick = function() end }
end
local function layerA()
	local pins = {}
	for i = 1, 14 do
		local cx, cy = -800 + (i % 5) * 380, -800 + math.floor(i / 5) * 500
		local h = ring(cx, cy, 90 + i * 12, 3 + i % 6, i % 2 == 0, 1 + (i % 3) * 0.4)
		if i == 4 then table.insert(h, 3, h[1]); table.insert(h, 4, h[2]) end -- a point twice
		if i == 6 then h = ring(cx, cy, 8, 4, true) end -- tiny
		pins[#pins + 1] = pinOf(i, h, { 0.2 + i / 20, 0.9 - i / 30, 0.4, 0.6 + (i % 3) / 10 })
	end
	return pins
end
local pinsA = layerA()
P.SetLayer("hull.a", pinsA, {})
nav.showWorldMap(9000)
local function setView(z, s)
	map.ScrollContainer.zoomPercent, map.ScrollContainer.currentScale = z, s
	stub.runMapFrame(map, 0)
end
local function clear()
	for _, f in ipairs(P.GetWorldFrames("hulls")) do f.hc = nil end
end
local function snap()
	if FRESH then clear(); P.Restyle() end
	local out = {}
	for i, f in ipairs(P.GetWorldFrames("hulls")) do
		local texs = {}
		for k, t in ipairs(f.texs) do
			texs[k] = { shown = t:IsShown(), off = { unpack(t.vertexOffset) }, col = t.vertexColor }
		end
		out[i] = { used = f.used, w = f.width, h = f.height, pts = f.points[1] and { f.points[1].x, f.points[1].y, f.scale },
			level = f:GetFrameLevel(), rim = f.rim, texs = texs, outline = { unpack(f.outline) }, shown = f:IsShown() }
	end
	return out
end
local steps = {}
local function step(name) steps[#steps + 1] = { name = name, hulls = snap() } end
local function hullAt(i) return pinsA[i].hull end
${script}
emit({ steps = steps, calls = ncalls })`,
	}).emitted[0];
}

// A scenario: zoom sweeps, canvas sizes, map changes, layer changes, colour changes and in-place edits.
const SCENARIO = `
	for pass = 1, 2 do
		for i = 0, 40 do
			local z = i / 40
			if pass == 2 then z = 1 - z end
			setView(z, 0.6 + 1.2 * z)
			step("zoom " .. pass .. "/" .. i)
		end
	end
	map.Child:SetSize(1300, 900); stub.runMapFrame(map, 0); step("canvas size")
	setView(0.3, 0.9); step("zoom after size")
	nav.showWorldMap(9001); step("other map")
	nav.showWorldMap(9000); step("back")
	setView(1, 1.8); step("zoom in")
	pinsA[3].color = { 0.9, 0.1, 0.1, 0.8 }; setView(0.2, 0.7); step("colour in place, zoom out")
	P.Restyle(); step("restyle")
	Polestar.Set("nav.areaAlpha", 0.5); step("area alpha")
	Polestar.Set("nav.areaAlpha", 1); step("area alpha back")
	hullAt(5)[3] = hullAt(5)[3] + 120; P.Restyle(); step("hull edited in place")
	local saved = pinsA[5].hull
	pinsA[5].hull = { 0, 0, 0, 0, 0, 0 }; P.Restyle(); step("collapsed")
	pinsA[5].hull = saved; P.Restyle(); step("restored")
	local b = layerA()
	P.SetLayer("hull.b", b, {}); step("second layer")
	P.SetLayerVisible("hull.a", false); step("first hidden")
	P.SetLayerVisible("hull.a", true); step("first back")
	pinsA[8], pinsA[2] = pinsA[2], pinsA[8]; P.SetLayer("hull.a", pinsA, {}); step("pins reordered")
	table.remove(pinsA, 1); P.SetLayer("hull.a", pinsA, {}); step("pin removed")
	for i = 0, 20 do setView(i / 20, 0.6 + 1.2 * i / 20); step("zoom end " .. i) end
	P.ClearLayer("hull.b"); step("layer cleared")`;

test('hulls laid out step by step equal a from-scratch layout (rim within the tolerance)', () => {
	const inc = run(SCENARIO);
	const fresh = run('FRESH = true\n' + SCENARIO);
	assert.equal(inc.steps.length, fresh.steps.length);
	let exact = 0, tolerant = 0, hulls = 0;
	for (let s = 0; s < inc.steps.length; s++) {
		const A = inc.steps[s].hulls, B = fresh.steps[s].hulls, name = inc.steps[s].name;
		assert.equal(A.length, B.length, `${name}: hull count`);
		for (let i = 0; i < A.length; i++) {
			const a = A[i], b = B[i], at = `${name} #${i}`;
			hulls++;
			for (const k of ['used', 'w', 'h', 'level', 'shown']) assert.deepEqual(a[k], b[k], `${at}: ${k}`);
			assert.deepEqual(a.pts, b.pts, `${at}: place`);
			assert.deepEqual(a.outline, b.outline, `${at}: outline`);
			assert.equal(a.texs.length, b.texs.length, `${at}: textures`);
			const ratio = a.rim / b.rim;
			assert.ok(ratio <= 1.25 + 1e-9 && ratio >= 0.8 - 1e-9, `${at}: rim ${a.rim} against ${b.rim}`);
			const same = Math.abs(a.rim - b.rim) < 1e-12;
			if (same) exact++; else tolerant++;
			for (let k = 0; k < a.texs.length; k++) {
				assert.equal(a.texs[k].shown, b.texs[k].shown, `${at}: texture ${k} shown`);
				assert.deepEqual(a.texs[k].col, b.texs[k].col, `${at}: texture ${k} colour`);
				if (same) {
					const x = a.texs[k].off, y = b.texs[k].off;
					assert.equal(x.length, 8);
					assert.equal(x.length, y.length);
					for (let j = 0; j < x.length; j++) assert.ok(Math.abs(x[j] - y[j]) < 1e-9, `${at}: texture ${k} offset ${j}`);
				}
			}
		}
	}
	assert.ok(hulls > 1000 && exact > 500 && tolerant > 50, `hulls ${hulls}, exact ${exact}, tolerant ${tolerant}`);
});

test('a zoom sweep sets no colours again and a same-size redraw lays nothing out again', () => {
	const out = run(`
		setView(0, 0.6); step("start")
		local shows = 0
		for _, f in ipairs(P.GetWorldFrames("hulls")) do
			for _, t in ipairs(f.texs) do
				local show = t.Show
				t.Show = function(...) shows = shows + 1; return show(...) end
			end
		end
		local c0, o0 = ncalls.color, ncalls.offset
		for i = 1, 60 do setView(i / 60, 0.6 + 1.2 * i / 60) end
		local zoomColor, zoomOffset = ncalls.color - c0, ncalls.offset - o0
		P.Restyle(); step("rim as the zoom is now")
		local o1 = ncalls.offset
		P.Restyle(); step("same")
		emit({ shows = shows, zoomColor = zoomColor, zoomOffset = zoomOffset, redrawOffset = ncalls.offset - o1 })`);
	assert.equal(out.shows, 0, 'visible pieces stay shown across rim changes and redraws');
	assert.equal(out.zoomColor, 0, 'colours stay while only the rim changes');
	assert.ok(out.zoomOffset > 0, 'the rim is laid out again');
	assert.equal(out.redrawOffset, 0, 'the same hulls at the same rim are not laid out again');
});

test('a reused hull frame takes clicks only inside the area it still draws', () => {
	const out = run(`
		local clicks = {}
		local function pin(name, hull)
			return { c = 0, wx = 0, wy = 0, areaOnly = true, hull = hull,
				onClick = function() clicks[#clicks + 1] = name end }
		end
		local shape = { -100, -100, -100, 100, 100, 100, 100, -100 }
		map.ScrollContainer.IsMouseOver = function() return true end
		local function drawAndClick(p)
			P.SetLayer("hull.a", { p }, {})
			assert(#P.GetWorldFrames("hulls") == 1)
			local c = map.Child
			local s = c:GetEffectiveScale()
			for _, x in ipairs({ 500, 800 }) do
				stub.cursor = { (c:GetLeft() + x) * s, (c:GetTop() - 500) * s }
				stub.fire("GLOBAL_MOUSE_DOWN", "LeftButton")
				stub.fire("GLOBAL_MOUSE_UP", "LeftButton")
			end
		end
		drawAndClick(pin("first", shape))
		setView(1, 2)
		drawAndClick(pin("replacement", shape))
		drawAndClick(pin("collapsed", { 0, 0, 0, 0, 0, 0 }))
		drawAndClick(pin("restored", shape))
		emit(clicks)`);
	assert.deepEqual(out, ['first', 'replacement', 'restored']);
});
