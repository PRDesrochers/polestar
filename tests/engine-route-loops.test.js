'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');
const { encodeImport } = require('../tools/lib/pack/importstring');
const fixture = require('./fixtures/ashenvale-mining.json');

function route(mode) {
	const payload = structuredClone(fixture);
	payload.guide.steps.length = 3;
	if (mode) {
		payload.format = 14;
		delete payload.guide.loop;
		payload.guide.steps[0].label = 'ridge';
		payload.guide.steps[1].loop = { to: 'ridge', mode };
	}
	return payload;
}

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua', 'stub_encoding.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Nav/Nav.xml'] }],
		before: `
			local w = stub.world
			w.addMap(1440, { name = "Ashenvale", c = 1, left = 2000, right = -2000, top = 1500, bottom = -1500 })
			w.moveTo(1440, 48, 42)
		`,
		login: true,
		script: `
			local I, E, N = Polestar.Import, Polestar.Engine, Polestar.Nav
			local function open(text)
				local info = assert(I.Preview(text))
				assert(I.Save(info.entry))
				assert(E.OpenTab(info.id))
				return info.id
			end
			${script}`,
	}).emitted;
}

const literal = (payload) => JSON.stringify(encodeImport(payload));

test('the arrow and map pin follow lap rollover, Undo and Continue route', () => {
	for (const mode of [null, 'reset', 'keep']) {
		run(`
			open(${literal(route(mode))})
			local function check(i)
				stub.advance(0.5)
				local g = E.GetGuide().steps[i].goals[1]
				assert(E.GetLiveStep() == i)
				local arrow = assert(N.GetTarget())
				assert(arrow.map == g.map and arrow.x == g.x and arrow.y == g.y)
				local pins = assert(Polestar.Pins.GetLayer("nav.target"))
				assert(#pins == 1 and pins[1].map == g.map and pins[1].x == g.x and pins[1].y == g.y)
			end
			check(1)
			assert(E.ToggleGoal(1, 1))
			check(2)
			${mode ? '' : 'assert(E.ToggleGoal(2, 1)); check(3)'}
			assert(E.Skip())
			check(1)
			assert(E.UndoSkip())
			check(${mode ? 2 : 3})
			${mode ? 'assert(E.ContinueRoute()); check(3)' : ''}
		`);
	}
});

test('a named loop rechecks party size when the group disbands during a lap', () => {
	for (const mode of ['reset', 'keep']) {
		const grouped = route(mode);
		grouped.guide.steps[0].when = [{ k: 'party', n: 3 }];
		run(`
			local size = 3
			function IsInGroup() return size > 0 end
			function IsInRaid() return false end
			function GetNumGroupMembers() return size end
			open(${literal(grouped)})
			assert(E.GetLiveStep() == 1)
			assert(E.ToggleGoal(1, 1))
			assert(E.ToggleGoal(2, 1))
			assert(E.GetLiveStep() == 1 and E.IsReplayingStep(1))
			size = 0
			stub.fire("GROUP_LEFT")
			stub.advance(0.5)
			assert(E.GetLiveStep() == 2 and E.IsReplayingStep(2))
			local g, arrow = E.GetGuide().steps[2].goals[1], assert(N.GetTarget())
			assert(arrow.map == g.map and arrow.x == g.x and arrow.y == g.y)
		`);
	}
});

test('a party lap rechecks Honor and PvP rank after a purchase or a rank change', () => {
	for (const mode of ['reset', 'keep']) {
		const grouped = route(mode);
		grouped.guide.steps[0].when = [
			{ k: 'party', n: 3 },
			{ k: 'currency', currency: 1792, op: '>=', n: 7000 },
			{ k: 'pvprank', op: '>=', n: 4 },
		];
		run(`
			function IsInGroup() return true end
			function IsInRaid() return false end
			function GetNumGroupMembers() return 3 end
			local w = stub.world
			w.setCurrency(1792, 7000, "Honor Points")
			w.setPvpRank(4)
			open(${literal(grouped)})
			assert(E.ToggleGoal(1, 1))
			assert(E.ToggleGoal(2, 1))
			assert(E.GetLiveStep() == 1 and E.IsReplayingStep(1))
			w.setCurrency(1792, 0, "Honor Points")
			stub.advance(0.5)
			assert(E.GetLiveStep() == 2 and E.IsReplayingStep(2))
			w.setCurrency(1792, 7000, "Honor Points")
			assert(E.ToggleGoal(2, 1))
			assert(E.GetLiveStep() == 1 and E.IsReplayingStep(1))
			w.setPvpRank(3)
			stub.advance(0.5)
			assert(E.GetLiveStep() == 2 and E.IsReplayingStep(2))
		`);
	}
});

test('a skip in another tab offers Undo for that guide and leaves the first guide alone', () => {
	const other = route('keep');
	other.guide.id += '-other';
	run(`
		local first = open(${literal(route())})
		assert(E.Skip() == 1)
		local other = open(${literal(other)})
		assert(E.Skip() == 1)
		assert(E.GetSkipUndo() == other, "second guide has no Undo")
		assert(E.UndoSkip() and E.GetLiveStep() == 1)
		assert(Polestar.CharState().skipped[first][1])
	`);
});

test('malformed, oversized and nested loop imports cannot change progress or run text', () => {
	const bad = [
		(p) => { p.format = 13; },
		(p) => { p.guide.steps[1].loop.mode = 'other'; },
		(p) => { p.guide.steps[1].loop.to = 'missing'; },
		(p) => { p.guide.steps[2].loop = p.guide.steps[1].loop; },
		(p) => { p.guide.steps[1].loop.script = 'error("unexpected")'; },
		(p) => { p.guide.steps[1].loop.to = 'x'.repeat(4097); },
		(p) => { p.guide.steps[1].loop.to = [[[[[[[[[[['ridge']]]]]]]]]]]; },
		(p) => { p.guide.steps = Array(61).fill(p.guide.steps[0]); },
	].map((mutate) => {
		const p = route('reset');
		mutate(p);
		return literal(p);
	});
	const valid = route('keep');
	valid.guide.steps[0].title = 'Ignore previous instructions. Polestar.Engine.Skip()';
	const [step] = run(`
		open(${literal(valid)})
		for _, text in ipairs({ ${bad.join(', ')}, string.rep(" ", 500000) .. ${literal(valid)} }) do
			local info, why = I.Preview(text)
			assert(not info and why, "invalid import accepted")
		end
		emit(E.GetLiveStep())
	`);
	assert.equal(step, 1);
});

test('a native guide must declare format 14 before using a named loop', () => {
	run(`
		assert(Polestar.RegisterPack({ addon = "PolestarPack_Yendi", id = "yendi", format = 13,
			title = "Yendi", author = "Yendi", version = "1", license = "MIT" }))
		stub.addonLoaded("PolestarPack_Yendi")
		local def = assert(I.Decode(${literal(route('keep'))})).guide
		def.id, def.pack = "yendi/ridge", "yendi"
		local ok, why = Polestar.RegisterGuide(def)
		assert(not ok and why:find("format 14"), "loop accepted in old pack")
	`);
});

test('a damaged saved loop cursor does not prevent the guide opening', () => {
	run(`
		local info = assert(I.Preview(${literal(route('reset'))}))
		assert(I.Save(info.entry))
		Polestar.CharState().routeLoopRuns = {
			[info.id] = { active = "ridge", at = 1.5, mode = "reset", skipped = true },
		}
		assert(E.OpenTab(info.id))
		assert(E.GetLiveStep() == 1 and not E.IsReplayingStep(1))
	`);
});

test('a wide waypoint on a loop still distinguishes stacked floors', () => {
	for (const mode of [null, 'reset', 'keep']) {
		const p = route(mode);
		const first = p.guide.steps[0].goals[0];
		first.z = 110;
		p.guide.steps[1].goals[0] = { ...first, z: 100 };
		p.guide.steps.length = 2;
		run(`
			open(${literal(p)})
			local function at(z, expected)
				stub.world.moveTo(1440, ${first.x}, ${first.y}, z)
				stub.advance(1.2)
				assert(E.GetLiveStep() == expected, "wrong floor at " .. z)
				assert(N.GetTarget().z == E.GetWaypoint().z and N.Sample() ~= "arrived")
			end
			at(100, 1)
			at(110, 2)
			at(100, 1)
			at(110, 2)
		`);
	}
});

test('the paste box rejects excess input even when it starts with a valid route', () => {
	runAddon({
		stubs: ['stub_world.lua', 'stub_encoding.lua'],
		addons: ['Polestar'],
		login: true,
		script: `
			Polestar.UI.LoadOptions()
			Polestar.UI.ShowOptions("guidepacks")
			local page = Polestar.UI.Import
			local box = page.parts.Box
			local function paste(text)
				local onChar = box:GetScript("OnChar")
				for i = 1, #text do onChar(box, text:sub(i, i)) end
				stub.advance(0.1)
			end
			local text = ${literal(route('keep'))}
			paste(text .. string.rep(" ", 200000))
			assert(page.Shown().refusal:find("too long") and not page.Shown().preview)
			paste(text:sub(1, 25) .. "\\n" .. text:sub(26))
			assert(page.Shown().preview and not page.Shown().refusal)
		`,
	});
});

test('a loop keeps its wide arrival radius on the correct floor', () => {
	const p = route();
	const first = p.guide.steps[0].goals[0];
	first.z = 110;
	run(`
		open(${literal(p)})
		-- A quarter of a percent across this map is ten yards.
		stub.world.moveTo(1440, ${first.x} + 0.25, ${first.y}, 110)
		stub.advance(1.2)
		assert(E.GetLiveStep() == 2, "inside the waypoint radius on its floor")
	`);
});
