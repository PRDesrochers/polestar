'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function snapshot(script, extra = []) {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', ...extra] }],
		login: true,
		script: `
		local P, E, read = Polestar, Polestar.Engine, Polestar.API.GetProgressSnapshot
		local own
		for i = 1, 30 do
			local key, value = debug.getupvalue(E.GetProgressSnapshot, i)
			if key == "Own" then own = value; break end
		end
		assert(own)
		stub.fire("QUEST_LOG_UPDATE")
		P.SetLiteMode(true)
		P.RegisterPack({ addon = "Polestar_Test", id = "test", format = 1, title = "Test", author = "Test", version = "1", license = "MIT" })
		local function start(steps)
			assert(P.RegisterGuide({ id = "test/route", pack = "test", title = "Route", steps = steps }))
			assert(E.SetGuide("test/route"))
			stub.advance(0.25)
			assert(P.LiteMode())
		end
		local function task() return { goals = { { t = "task", text = "Work" } } } end
		${script}`,
	}).emitted[0];
}

test('looking ahead leaves event watches alone, even on a partial read', () => {
	const result = snapshot(`
		local money, upgrade = task(), task()
		money.when = { { k = "money", op = ">=", n = 0 }, { k = "has", item = 6948, neg = true } }
		upgrade.when = { { k = "upgrade", item = 6948 } }
		start({ task(), money, upgrade })
		P.Compat.reads.money, own.upgradeAsked = nil, nil
		P.Gear = { IsEnabled = function() return true end }
		-- An item the engine has never checked. A later bag change should stay quiet.
		money.when[2].item = 4306
		local s = read()
		stub.world.items[4306] = 1
		emit({ state = s.state, stop = s.upcomingStop, first = s.upcoming[1].index,
			money = P.Compat.reads.money, upgrade = own.upgradeAsked, watched = P.Compat.ItemsChanged() })
	`);
	assert.deepEqual(result, { state: 'active', stop: 'unavailable', first: 2, watched: false });
});

test('a snapshot rechecks a different faction without replacing the starting-zone cache', () => {
	const result = snapshot(`
		start({ task(), task() })
		local guide = E.GetGuide()
		guide.races = { "Human" }
		own.otherStart(guide)
		local saved = own.otherCache[guide]
		saved.faction = "Horde"
		local original, checked = P.Guides.OtherStart, false
		P.Guides.OtherStart = function(g, player)
			checked = true
			return original(g, player)
		end
		local s = read()
		emit({ state = s.state, checked = checked, same = own.otherCache[guide] == saved, faction = saved.faction })
	`);
	assert.deepEqual(result, { state: 'active', checked: true, same: true, faction: 'Horde' });
});

test('checking a failed objective does not record an escort failure', () => {
	const result = snapshot(`
		stub.world.onQuest(101, { 5 })
		start({ { goals = { { t = "kill", quest = 101, oi = 1, target = "Wolf" }, task().goals[1] } } })
		P.Compat.IsQuestFailed = function(q) return q == 101 end
		local s = read()
		emit({ status = s.live.goals[1].status, failed = own.wasFailed[101], escort = own.escortFailed[101] })
	`);
	assert.deepEqual(result, { status: 'skipped' });
});

test('the first read uses the settled wait countdown even when the clock has moved on', () => {
	const result = snapshot(`
		start({ { goals = { { t = "wait", seconds = 30 } } }, task() })
		local time = GetTime
		GetTime = function() return time() + 60 end
		local s = read()
		GetTime = time
		emit(s.live.goals[1])
	`);
	assert.equal(result.status, 'open');
	assert.equal(result.progress.current, 30);
});

test('a pack cannot put a table or its keys in the snapshot through a scalar field', () => {
	const result = snapshot(`
		start({ task() })
		local route = E.GetGuide()
		-- A pack still owns the registered table and could change it after validation.
		local cyclic = {}
		cyclic.self = cyclic
		route.title = cyclic
		local s = read()
		emit({ state = s.state, title = s.guide and s.guide.title })
	`);
	assert.deepEqual(result, { state: 'active' });
});

test('a long pack still reports the live step before any window requests step numbers', () => {
	const result = snapshot(`
		local steps = {}
		for i = 1, 400 do steps[i] = task() end
		start(steps)
		local s = read()
		emit({ state = s.state, index = s.live and s.live.index })
	`);
	assert.deepEqual(result, { state: 'active', index: 1 });
});

test('a replaced account is left alone until the engine settles on it', () => {
	const result = snapshot(`
		start({ task(), task() })
		assert(read().state == "active")
		PolestarDB = nil
		emit({ state = read().state, untouched = PolestarDB == nil })
	`);
	assert.deepEqual(result, { state: 'not_ready', untouched: true });
});

test('a profession guide reads its existing material count without rebuilding its plan', () => {
	const result = snapshot(`
		stub.world.learnSkill(197, "Tailoring", 10, 75)
		assert(P.RegisterGuide({ id = "test/sewing", pack = "test", title = "Tailoring", category = "Professions",
			sections = { { skill = "Tailoring", skillLine = 197, from = 1, to = 75 } },
			steps = { { section = 1, goals = { { t = "collect", item = 2589, itemName = "Linen Cloth", count = 40 } } } }
		}))
		assert(E.SetGuide("test/sewing"))
		stub.advance(0.25)
		local s = read()
		emit({ state = s.state, progress = s.live and s.live.goals[1].progress })
	`);
	assert.deepEqual(result, { state: 'active', progress: { current: 0, required: 40 } });
});

test('a failed live read restores tracking and the next evaluation can be read', () => {
	const result = snapshot(`
		start({ task(), task() })
		local clock, ticks = debugprofilestop, 0
		debugprofilestop = function()
			ticks = ticks + 1
			return ticks == 1 and 0 or 10
		end
		local stopped = read()
		debugprofilestop = clock
		P.Compat.reads.money = nil
		P.Compat.GetMoney()
		local tracked = P.Compat.reads.money
		local replacement = task()
		replacement.title = "New plan"
		assert(P.API.ReplaceSteps("test/route", { replacement }))
		stub.advance(0.25)
		local s = read()
		emit({ stopped = stopped, tracked = tracked, title = s.live.title, total = s.guide.stepTotal })
	`);
	assert.deepEqual(result, { stopped: { schemaVersion: 1, state: 'unavailable' }, tracked: true, title: 'New plan', total: 1 });
});

test('a preview never builds or refreshes the quest follow-up index', () => {
	const result = snapshot(`
		local Q = P.QuestDB
		local gated = task()
		gated.when = { { k = "turnedin", q = 101, neg = true } }
		start({ task(), task(), gated })
		Q.SetMeta({})
		local s = read()
		local cold = not Q.FollowUpsReady()
		Q.FollowUps(101)
		local ready = Q.FollowUpsReady()
		Q.AddChunk("quests", 101, 101, "")
		emit({ stop = s.upcomingStop, first = s.upcoming[1].index, cold = cold,
			ready = ready, stale = not Q.FollowUpsReady() })
	`, ['Quests/QuestDB.lua']);
	assert.deepEqual(result, { stop: 'unavailable', first: 2, cold: true, ready: true, stale: true });
});
