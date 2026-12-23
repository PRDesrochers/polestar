'use strict';
// goalApplies (asked for every goal on every evaluation) leaves out the calls whose answer it already has: a goal
// without `only` is not matched against the character (Guides.Matches), a goal with a quest is not asked for an
// availability quest (Own.availabilityQuest), a guide with no race list is not asked whether it is another race's
// start (Own.otherStart), and the passed-goals set (Own.goneOf) is read from the loaded guide's cache while the
// cache is current. What each answers stays what it was: an `only` still turns a goal away, a passed goal is still
// not the character's, and a guide with a race list is still asked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { playGuide } = require('./helpers/play-guide');

const GOALS = ['step One', '  accept 783', '  task "Ask the guard"', '  collect 750 x2', 'step Then', '  task "Go on"'];

const FIND_OWN = `
local function findOwn(E)
	for _, fn in pairs(E) do
		if type(fn) == "function" then
			for i = 1, 255 do
				local n, v = debug.getupvalue(fn, i)
				if not n then break end
				if n == "Own" and type(v) == "table" then return v end
			end
		end
	end
end
local Own = assert(findOwn(E))
local KA, G = E.KindAccess, Polestar.Guides
local guide = KA.guide()
local function goal(s, g) return guide.steps[s].goals[g] end
local counts = { matches = 0, avail = 0, other = 0, goneOf = 0 }
local m, a, o, gof = G.Matches, Own.availabilityQuest, Own.otherStart, Own.goneOf
G.Matches = function(...) counts.matches = counts.matches + 1 return m(...) end
Own.availabilityQuest = function(...) counts.avail = counts.avail + 1 return a(...) end
Own.otherStart = function(...) counts.other = counts.other + 1 return o(...) end
Own.goneOf = function(...) counts.goneOf = counts.goneOf + 1 return gof(...) end
local function zero() counts.matches, counts.avail, counts.other, counts.goneOf = 0, 0, 0, 0 end
local function applies(s, g) return KA.goalApplies(goal(s, g)) end
`;

test('a goal without `only`, with a quest, in a guide with no races is not matched, looked up or asked about', () => {
	const [r] = playGuide(GOALS, `${FIND_OWN}
		applies(1, 1) applies(1, 2) applies(1, 3) -- the first reads fill the passed-goals cache
		zero()
		local accept, task, collect = applies(1, 1), applies(1, 2), applies(1, 3)
		emit({ accept = accept, task = task, collect = collect, c = counts })`);
	assert.equal(r.accept, true);
	assert.equal(r.task, true);
	assert.equal(r.collect, true);
	assert.equal(r.c.matches, 0, 'no Guides.Matches without an `only`');
	assert.equal(r.c.other, 0, 'no Own.otherStart for a guide without races');
	assert.equal(r.c.goneOf, 0, 'no Own.goneOf while the cache is current');
	assert.equal(r.c.avail, 2, 'an availability quest only for the two goals without a quest');
});

test('an `only` still turns a goal away, a race list is still asked, and a passed goal is still not the character\'s', () => {
	const [r] = playGuide(GOALS, `${FIND_OWN}
		local out = {}
		applies(1, 1)
		goal(1, 2).only = { classes = { "MAGE" } }
		out.mage = applies(1, 2)
		goal(1, 2).only = { classes = { "WARRIOR" } }
		out.warrior = applies(1, 2)
		goal(1, 2).only = nil
		-- A race list: the guide is asked (the answer comes from the cache after the first).
		guide.races = { "Night Elf" }
		Own.otherCache[guide] = nil
		zero()
		out.withRaces = applies(1, 1)
		out.otherAsked = counts.other
		guide.races = nil
		Own.otherCache[guide] = nil
		-- A passed goal: gone for the character until the set is replaced.
		local key = Own.passKeys(guide)[2]
		local state = Polestar.CharState()
		state.gone = { [guide.id] = { [key] = { [Own.goalId(goal(2, 1))] = true } } }
		Own.goneGen = Own.goneGen + 1
		out.passedStep = applies(2, 1)
		out.otherStep = applies(1, 1)
		state.gone = nil
		Own.goneGen = Own.goneGen + 1
		out.back = applies(2, 1)
		emit(out)`);
	assert.equal(r.mage, false, 'a Mage-only goal is not a Warrior\'s');
	assert.equal(r.warrior, true);
	assert.ok(r.otherAsked > 0, 'a guide with a race list is asked');
	assert.equal(r.withRaces, true);
	assert.equal(r.passedStep, false, 'a passed goal is out');
	assert.equal(r.otherStep, true, 'a goal of another step is not');
	assert.equal(r.back, true, 'the set replaced, the goal is back');
});

test('a late faction choice rechecks another race’s starting zone without a class or level change', () => {
	const [r] = playGuide(GOALS, `${FIND_OWN}
		local start = { races = { "Night Elf" }, minLevel = 1, faction = "Alliance" }
		local before = Own.otherStart(start)
		w.faction = "Alliance"
		stub.fire("NEUTRAL_FACTION_SELECT_RESULT")
		stub.advance(1)
		emit({ before = before, after = Own.otherStart(start), missing = KA.goalApplies(nil) })`, 'w.faction = "Neutral"');
	assert.deepEqual(r, { before: false, after: true, missing: false });
});
