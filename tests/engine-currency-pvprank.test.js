'use strict';
// Runtime coverage for live currency and current PvP-rank goals and predicates.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { playGuide, statuses, SAVED_ID } = require('./helpers/play-guide');

test('currency shortfall updates until the linked item is acquired, then stays complete', () => {
	const [below, reached, shortfall, acquired, continued] = playGuide(
		['step Earn and buy', '  currency 1792 7000 "Honor Points" for item 123', '  task "Buy the item"', 'step Continue', '  task "Continue"'],
		`w.setCurrency(1792, 6946, "Honor Points")
		snap()
		w.setCurrency(1792, 7000, "Honor Points")
		snap()
		w.setCurrency(1792, 6500, "Honor Points")
		snap()
		w.addItem(123, 1)
		snap()
		E.ToggleGoal(1, 2)
		snap()`,
	);
	assert.deepEqual([below.live, statuses(below, 1)[0], below.steps[0].goals[0].cur], [1, 'active', 6946]);
	assert.equal(statuses(reached, 1)[0], 'done');
	assert.deepEqual([shortfall.live, statuses(shortfall, 1)[0], shortfall.steps[0].goals[0].cur], [1, 'active', 6500]);
	assert.equal(statuses(acquired, 1)[0], 'done');
	assert.equal(continued.live, 2);
});

test('a passed step keeps its currency and rank goals after the balance is spent or the rank drops', () => {
	const [passed, spent] = playGuide(
		['step Earn', '  currency 1792 7000 "Honor Points" for item 123', '  pvprank 4', 'step Buy', '  task "Buy and use the item"'],
		`w.setPvpRank(4)
		w.setCurrency(1792, 7000, "Honor Points")
		snap()
		w.setCurrency(1792, 0, "Honor Points")
		w.setPvpRank(3)
		snap()`,
	);
	assert.equal(passed.live, 2);
	assert.deepEqual([spent.live, statuses(spent, 1)], [2, ['done', 'done']]);
});

test('PvP-rank goals report the current rank and predicates update live', () => {
	const [none, progress, complete, conditions] = playGuide(
		['step Reach rank', '  pvprank 4', 'step Continue', '  task "Continue"', 'step Currency gate', '  when currency 1792 >= 7000', '  task "Currency"', 'step Rank gate', '  when pvprank>=4', '  task "Rank"'],
		`w.setPvpRank(0)
		w.setCurrency(1792, 6000, "Honor Points")
		snap()
		w.setPvpRank(3)
		snap()
		w.setPvpRank(4)
		snap()
		w.setCurrency(1792, 7000, "Honor Points")
		snap()`,
	);
	assert.deepEqual([none.live, none.steps[0].goals[0].cur, none.steps[0].goals[0].max], [1, 0, 4]);
	assert.deepEqual([progress.live, progress.steps[0].goals[0].cur, progress.steps[0].goals[0].max], [1, 3, 4]);
	assert.equal(statuses(complete, 1)[0], 'done');
	assert.equal(complete.live, 2);
	assert.deepEqual(conditions.steps.slice(2).map((step) => step.applies), [true, true]);
});

test('rank goals show RP and weekly progress without making RP a completion condition', () => {
	const [unranked, sameRank, ranked, capped, rankOnly] = playGuide(
		['step Reach rank', '  pvprank 4'],
		`local function snapshot()
			stub.advance(0.5)
			local goal = E.GetStepView(1).goals[1]
			local p = goal.progress
			emit({
				status = goal.status, manual = goal.manual, cur = p.cur, max = p.max,
				rankPoints = p.rankPoints, threshold = p.rankPointsThreshold,
				remaining = p.rankPointsRemaining, total = p.totalRankPoints,
				weeklyCeiling = p.weeklyRankCeiling, weeklyCapped = p.weeklyCapped,
			})
		end
		w.setPvpProgression({ rank = 0, rankPoints = 615, rankPointsThreshold = 750, weeklyRankCeiling = 11, weeklyCapped = false, rankBase = 0 })
		snapshot()
		w.setPvpProgression({ rank = 0, rankPoints = 620, rankPointsThreshold = 750, weeklyRankCeiling = 11, weeklyCapped = false, rankBase = 0 })
		snapshot()
		w.setPvpProgression({ rank = 1, rankPoints = 0, rankPointsThreshold = 900, weeklyRankCeiling = 11, weeklyCapped = false, rankBase = 750 })
		snapshot()
		w.setPvpProgression({ rank = 1, rankPoints = 0, rankPointsThreshold = 900, weeklyRankCeiling = 11, weeklyCapped = true, rankBase = 750 })
		snapshot()
		C_MajorFactions.IsWeeklyRenownCapped = nil
		w.setPvpProgression({ rank = 1 })
		snapshot()`,
	);
	assert.deepEqual(unranked, {
		status: 'active', manual: false, cur: 0, max: 4, rankPoints: 615,
		threshold: 750, remaining: 135, total: 615, weeklyCeiling: 11, weeklyCapped: false,
	});
	assert.deepEqual(sameRank, {
		status: 'active', manual: false, cur: 0, max: 4, rankPoints: 620,
		threshold: 750, remaining: 130, total: 620, weeklyCeiling: 11, weeklyCapped: false,
	});
	assert.deepEqual(ranked, {
		status: 'active', manual: false, cur: 1, max: 4, rankPoints: 0,
		threshold: 900, remaining: 900, total: 750, weeklyCeiling: 11, weeklyCapped: false,
	});
	assert.equal(capped.weeklyCapped, true);
	assert.equal(capped.remaining, undefined);
	assert.equal(capped.status, 'active');
	assert.deepEqual(rankOnly, { status: 'active', manual: false, cur: 1, max: 4 });
});

test('a change in Rank Points or the weekly cap refreshes the bar without a rank change', () => {
	const [result] = playGuide(['step Reach rank', '  pvprank 4'],
		`w.setPvpProgression({ rank = 0, rankPoints = 615, rankPointsThreshold = 750, weeklyCapped = false })
		stub.advance(0.5)
		local updates = 0
		Polestar.On("STEP_UPDATED", function() updates = updates + 1 end)
		w.pvpProgression.rankPoints = 620
		stub.fire("UPDATE_FACTION"); stub.advance(0.5)
		local gained = updates
		w.pvpProgression.weeklyCapped = true
		stub.fire("UPDATE_FACTION"); stub.advance(0.5)
		local capped = updates
		stub.fire("UPDATE_FACTION"); stub.advance(0.5)
		emit({ gained = gained, capped = capped, repeated = updates })`);
	assert.deepEqual(result, { gained: 1, capped: 2, repeated: 2 });
});

test('the renown-level event refreshes an open rank goal', () => {
	const [result] = playGuide(
		['step Reach rank', '  pvprank 1', 'step Continue', '  task "Continue"'],
		`w.setPvpProgression({ rank = 0, rankPoints = 615, rankPointsThreshold = 750, weeklyRankCeiling = 11, weeklyCapped = false, rankBase = 0 })
		stub.advance(0.5)
		local before = E.GetLiveStep()
		w.pvpRank = 1
		stub.advance(0.5)
		local withoutEvent = E.GetLiveStep()
		stub.fire("MAJOR_FACTION_RENOWN_LEVEL_CHANGED", 2800)
		stub.advance(0.5)
		emit({ before = before, withoutEvent = withoutEvent, afterEvent = E.GetLiveStep() })`,
	);
	assert.deepEqual(result, { before: 1, withoutEvent: 1, afterEvent: 2 });
});

test('maximum rank does not invent a next-rank threshold', () => {
	const [maxRank] = playGuide(
		['step Reach rank', '  pvprank 14', '  task "Stay on this step"'],
		`w.setPvpProgression({ rank = 14, rankPoints = 50, rankPointsThreshold = 900, maxLevel = 14, weeklyRankCeiling = 14, weeklyCapped = true, rankBase = 10000 })
		stub.advance(0.5)
		local goal = E.GetStepView(1).goals[1]
		emit({
			status = goal.status, cur = goal.progress.cur, max = goal.progress.max,
			rankPoints = goal.progress.rankPoints, threshold = goal.progress.rankPointsThreshold,
			total = goal.progress.totalRankPoints, weeklyCeiling = goal.progress.weeklyRankCeiling,
			weeklyCapped = goal.progress.weeklyCapped,
		})`,
	);
	assert.deepEqual(maxRank, {
		status: 'done', cur: 14, max: 14, total: 10050, weeklyCeiling: 14, weeklyCapped: true,
	});
});

test('unreadable currency and rank goals are manual, while unreadable predicates do not hold', () => {
	const [manual, ticked] = playGuide(
		['step Confirm manually', '  currency 1792 7000 "Honor Points"', '  pvprank 4', 'step Continue', '  task "Continue"'],
		`w.unsupport("currency")
		w.unsupport("pvpRank")
		snap()
		E.ToggleGoal(1, 1)
		E.ToggleGoal(1, 2)
		snap()`,
	);
	const [unknown] = playGuide(
		['step Unknown values', '  when currency 1792 >= 1', '  when pvprank>=1', '  task "Gated"', 'step Continue', '  task "Continue"'],
		`w.unsupport("currency")
		w.unsupport("pvpRank")
		snap()`,
	);
	assert.deepEqual(manual.steps.map((step) => step.applies), [true, true]);
	assert.deepEqual(manual.steps[0].goals.map((goal) => goal.manual), [true, true]);
	assert.equal(manual.live, 1);
	assert.equal(ticked.live, 2);
	assert.deepEqual(unknown.steps.map((step) => step.applies), [false, true]);
	assert.equal(unknown.live, 2);
});

test('Guides.Validate accepts the new schema and rejects malformed ranks, currencies, and predicates', () => {
	const [out] = playGuide(['step One', '  task "A"'], `local V = Polestar.Guides.Validate
		local function guide(goal, when)
			return { id = "test/v", title = "V", steps = { { when = when, goals = { goal } } } }
		end
		emit({
			good = V(guide({ t = "currency", currency = 1792, amount = 7000, currencyName = "Honor Points", forItem = 123 }, {
				{ k = "currency", currency = 1792, op = ">=", n = 7000 }, { k = "pvprank", op = ">=", n = 4 },
			})) == nil and V(guide({ t = "pvprank", pvpRank = 4 })) == nil,
			currency = V(guide({ t = "currency", currency = 0, amount = 7000, currencyName = "Honor Points" })) or "",
			item = V(guide({ t = "currency", currency = 1792, amount = 7000, currencyName = "Honor Points", forItem = 0 })) or "",
			rank = V(guide({ t = "pvprank", pvpRank = 15 })) or "",
			negCurrency = V(guide({ t = "pvprank", pvpRank = 4 }, { { k = "currency", currency = 1792, op = ">=", n = 1, neg = true } })) or "",
			huge = V(guide({ t = "pvprank", pvpRank = 4 }, { { k = "currency", currency = 1792, op = ">=", n = 9007199254740992 } })) or "",
			blank = V(guide({ t = "currency", currency = 1792, amount = 1, currencyName = "   " })) or "",
			highRank = V(guide({ t = "pvprank", pvpRank = 4 }, { { k = "pvprank", op = ">=", n = 15 } })) or "",
		})`);
	assert.equal(out.good, true);
	assert.match(out.currency, /bad currency/);
	assert.match(out.item, /bad forItem/);
	assert.match(out.rank, /bad PvP rank/);
	assert.match(out.negCurrency, /bad when/);
	assert.match(out.huge, /bad when/);
	assert.match(out.blank, /bad currency/);
	assert.match(out.highRank, /bad when/);
});

test('the PvP rank event alone advances the guide', () => {
	const [step] = playGuide(['step Rank', '  pvprank 1', 'step After', '  task "Continue"'],
		`w.pvpRank = 1
		stub.fire("PLAYER_PVP_RANK_CHANGED")
		stub.advance(0.5)
		emit(E.GetLiveStep())`);
	assert.equal(step, 2);
});

test('secret values stay unknown even for less-than gates and readable rank needs no RP', () => {
	const [hidden, rank] = playGuide([
		'step Goals', '  currency 1792 7000 "Honor Points"', '  pvprank 4',
		'step Currency', '  when currency 1792 < 1', '  task "Currency"',
		'step Rank', '  when pvprank<1', '  task "Rank"',
	], `snap()
		w.setPvpProgression({ rank = 0, rankPoints = 777, rankPointsThreshold = 777, weeklyRankCeiling = 777 })
		snap()`, `function issecretvalue(value) return value == 777 or value == 3 end
		w.setCurrency(1792, 777, "Honor")
		w.pvpRank = 3`);
	assert.deepEqual(hidden.steps[0].goals.map((goal) => goal.manual), [true, true]);
	assert.deepEqual(hidden.steps.map((step) => step.applies), [true, false, false]);
	assert.equal(rank.steps[0].goals[1].cur, 0);
	assert.equal(rank.steps[2].applies, true);
});

test('linked purchases survive either event order, losing the item and a reload on that character', () => {
	const lines = ['step Buy', '  currency 1792 7000 "Honor" for item 123', '  task "Continue"'];
	for (const buy of ['w.addItem(123, 1)', 'w.equip(123, true)', 'w.bank[123] = 1; stub.fire("PLAYERBANKSLOTS_CHANGED", 1)']) {
		for (const actions of [[buy, 'w.setCurrency(1792, 0)'], ['w.setCurrency(1792, 0)', buy]]) {
			const [mark, after] = playGuide(lines, `${actions.join('\nstub.advance(0.5)\n')}
				stub.advance(0.5)
				emit((PolestarCharDB.manual["${SAVED_ID}"] or {})["1:1"] or false)
				w.bank[123] = nil
				w.removeItem(123)
				w.equip(123, false)
				snap()`, 'w.setCurrency(1792, 7000)');
			assert.equal(mark, true, buy);
			assert.equal(statuses(after, 1)[0], 'done');
		}
	}
	const [reload] = playGuide(lines, 'snap()', 'w.setCurrency(1792, 0)', `PolestarCharDB = { manual = { ["${SAVED_ID}"] = { ["1:1"] = true } } }`);
	const [alt] = playGuide(lines, 'snap()', 'w.setCurrency(1792, 0)');
	assert.equal(statuses(reload, 1)[0], 'done');
	assert.equal(statuses(alt, 1)[0], 'active');
});

test('denied client reads fall back independently and a secret name uses the author label', () => {
	const [before, after] = playGuide(['step Goals', '  currency 1792 7000 "Honor"', '  pvprank 4'],
		`local goals = E.GetStepView(1).goals
		emit({ text = goals[1].text, rank = goals[2].progress.cur, capped = goals[2].progress.weeklyCapped })
		C_CurrencyInfo.GetCurrencyInfo = error
		C_MajorFactions.GetMajorFactionProgressionInfo = error
		stub.fire("CURRENCY_DISPLAY_UPDATE")
		stub.fire("UPDATE_FACTION")
		snap()`,
		`function issecretvalue(v) return v == "Hidden" end
		w.setCurrency(1792, 1, "Hidden")
		C_MajorFactions.IsWeeklyRenownCapped = error
		C_MajorFactions.GetTotalReputationForRenownLevel = error`);
	assert.deepEqual(before, { text: 'Have at least 7000 Honor', rank: 0 });
	assert.deepEqual(after.steps[0].goals.map((goal) => goal.manual), [true, true]);
});

test('the currency event alone advances the live step and a readable name wins', () => {
	const [out] = playGuide(['step Earn', '  currency 1792 7000 "Fallback"', 'step Continue', '  task "Continue"'],
		`local text = E.GetStepView(1).goals[1].text
		w.currencies[1792].quantity = 7000
		stub.advance(0.5)
		local before = E.GetLiveStep()
		stub.fire("CURRENCY_DISPLAY_UPDATE", 1792)
		stub.advance(0.5)
		emit({ text = text, before = before, after = E.GetLiveStep() })`,
		'w.setCurrency(1792, 6946, "Honor Points")');
	assert.deepEqual(out, { text: 'Have at least 7000 Honor Points', before: 1, after: 2 });
});
