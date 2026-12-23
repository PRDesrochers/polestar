'use strict';
// Engine.ItemGuides: the guides whose steps use an item, the active one with its step, then the
// guides ahead along `next`, then any other guide, steps for this character only.
// Real Core manifest, stub world; the QoL side: tests/qol-kept-line.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');
const { TEST_PACK, TEST_SOURCE } = require('./helpers/packs');

const WORLD = `
local w = stub.world
w.addMap(1429, { name = "Elwynn Forest", c = 0, left = 1500, right = -1500, top = 500, bottom = -1500 })
w.race, w.faction, w.class, w.className, w.level = "Human", "Alliance", "WARRIOR", "Warrior", 10
`;

const HEAD = 'pack = "test", faction = "Alliance", minLevel = 1, maxLevel = 20, zone = 1429';
const GUIDES = `
Polestar.RegisterGuide({ id = "test/a", title = "A", ${HEAD}, next = "test/b", steps = {
	{ title = "Spare", goals = { { t = "level", level = 11 } } },
	{ title = "Use it", goals = { { t = "use", item = 900, itemName = "Thing 900", map = 1429, x = 30, y = 50 } } },
} })
Polestar.RegisterGuide({ id = "test/b", title = "B", ${HEAD}, next = "test/c", steps = {
	{ goals = { { t = "buy", item = 900, itemName = "Thing 900", npc = 1, npcName = "Vendor", map = 1429, x = 30, y = 50 } } },
	{ goals = { { t = "use", item = 901, itemName = "Thing 901", map = 1429, x = 30, y = 50 } } },
	{ goals = { { t = "use", item = 902, itemName = "Thing 902", only = { classes = { "MAGE" } }, map = 1429, x = 30, y = 50 } } },
	{ only = { classes = { "MAGE" } }, goals = { { t = "use", item = 903, itemName = "Thing 903", map = 1429, x = 30, y = 50 } } },
} })
Polestar.RegisterGuide({ id = "test/c", title = "C", ${HEAD}, next = "test/a", steps = {
	{ goals = { { t = "collect", item = 900, itemName = "Thing 900", map = 1429, x = 30, y = 50 } } },
} })
Polestar.RegisterGuide({ id = "test/d", title = "D", ${HEAD}, steps = {
	{ goals = { { t = "collect", item = 910, itemName = "Thing 910", quest = 7001, map = 1429, x = 30, y = 50 } } },
} })
`;

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua'],
		before: WORLD,
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'QoL/QoL.xml'] }],
		script: `${TEST_PACK}
${TEST_SOURCE}
${GUIDES}
E = Polestar.Engine
stub.login()
E.SetGuide("test/a")
stub.advance(0.6)
E.ItemGuides(900) -- starts the scan of every guide
stub.advance(2)
local function ids(list)
	if not list then return false end
	local t = {}
	for i, e in ipairs(list) do t[i] = e.guide.id .. ":" .. tostring(e.step) end
	return t
end
${script}`,
	}).emitted;
}

test('the active guide with its step, then the guides ahead; a loop back to the active guide stops', () => {
	const [out] = run('emit({ item = ids(E.ItemGuides(900)), later = ids(E.ItemGuides(901)), none = ids(E.ItemGuides(555)) })');
	assert.deepEqual(out.item, ['test/a:2', 'test/b:nil', 'test/c:nil']);
	assert.deepEqual(out.later, ['test/b:nil']);
	assert.equal(out.none, false);
});

test('steps and goals for another class are left out', () => {
	const [out] = run('emit({ goal = ids(E.ItemGuides(902)), step = ids(E.ItemGuides(903)) })');
	assert.equal(out.goal, false);
	assert.equal(out.step, false);
});

test('a second call answers the same from the cached index', () => {
	const [out] = run('emit({ a = ids(E.ItemGuides(901)), b = ids(E.ItemGuides(901)) })');
	assert.deepEqual(out.a, out.b);
});

test('a guide off the route is listed, until its quest for the item is handed in', () => {
	const [out] = run(`
		local before = ids(E.ItemGuides(910))
		stub.world.completed[7001] = true
		emit({ before = before, after = ids(E.ItemGuides(910)) })`);
	assert.deepEqual(out.before, ['test/d:nil']);
	assert.equal(out.after, false);
});

test('only a guide off the route is marked far', () => {
	const [out] = run('emit({ route = E.ItemGuides(901)[1].far == true, off = E.ItemGuides(910)[1].far == true })');
	assert.equal(out.route, false);
	assert.equal(out.off, true);
});

test('another open tab keeps its items and is listed with its step', () => {
	const [out] = run(`
		E.OpenTab("test/b", false)
		stub.advance(0.6)
		emit({ list = ids(E.ItemGuides(901)), kept = E.KeptItems()[901] or false })`);
	assert.deepEqual(out.list, ['test/b:2']);
	assert.equal(out.kept, 2);
});

test('replacing a guide refreshes its items even when the guide count stays the same', () => {
	const [out] = run(`
		assert(Polestar.Guides.ReplaceSteps("test/d", {
			{ goals = { { t = "collect", item = 911, itemName = "Thing", quest = 7001 } } }
		}))
		E.ItemGuides(911)
		stub.advance(2)
		emit({ ids(E.ItemGuides(910)), ids(E.ItemGuides(911)) })`);
	assert.deepEqual(out, [false, ['test/d:nil']]);
});

test('a warm lookup of hits and misses does not allocate or list guides again', () => {
	const [out] = run(`
		local calls, list = 0, Polestar.Guides.List
		Polestar.Guides.List = function(...) calls = calls + 1 return list(...) end
		local function hover()
			assert(E.ItemGuides(900) and E.ItemGuides(910) and not E.ItemGuides(555))
		end
		for i = 1, 10 do hover() end
		collectgarbage("stop")
		local base = collectgarbage("count")
		for i = 1, 1000 do hover() end
		local delta = collectgarbage("count") - base
		emit({ calls, delta })`);
	assert.deepEqual(out, [0, 0]);
});

test('the eight-guide limit includes route guides and counts each remaining guide once', () => {
	const [out] = run(`
		local g = Polestar.Guides.Get("test/c")
		for i = 1, 10 do
			local id = "test/many"..i
			g.next = id
			assert(Polestar.RegisterGuide({ id = id, title = id, ${HEAD}, steps = {
				{ goals = { { t = "collect", item = 900, quest = 7001, itemName = "Thing" },
					{ t = "collect", item = 900, quest = 7002, itemName = "Thing" } } }
			} }))
			g = Polestar.Guides.Get(id)
		end
		Polestar.Fire("GUIDES_REGISTERED")
		E.ItemGuides(900)
		stub.advance(2)
		local list = E.ItemGuides(900)
		emit({ #list, list[8].guide.id, list[8].far == true, list.more })`);
	assert.deepEqual(out, [8, 'test/many5', false, 5]);
});

test('the first open tooltip refreshes when the wider index finishes', () => {
	const [out] = run(`
		local refreshed = 0
		function GameTooltip:GetItem() return "Thing", "item:910" end
		function GameTooltip:RefreshData()
			if E.ItemGuides(910) and not E.ItemGuidesPending() then refreshed = refreshed + 1 end
		end
		GameTooltip:Show()
		Polestar.Fire("GUIDES_REGISTERED")
		E.ItemGuides(910)
		stub.advance(2)
		emit(refreshed)`);
	assert.equal(out, 1);
});
