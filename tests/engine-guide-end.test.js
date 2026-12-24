'use strict';
// Exercise the shipped routes in the addon. Step numbers here are the ones
// in the guide window, after the character's route has been planned.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function play({ guide, race, cls, level, before = '', script }) {
	const faction = guide.includes('/horde/') ? 'Horde' : 'Alliance';
	return runAddon({
		stubs: ['stub_world.lua', 'stub_party.lua'],
		addons: ['Polestar', 'Polestar_Guides', 'Polestar_Guides_' + faction],
		before: `
			local w = stub.world
			w.race, w.raceName, w.class, w.faction, w.level = "${race}", "${race}", "${cls}", "${faction}", ${level}
			${before}
		`,
		script: `
			local E, id, w = Polestar.Engine, "${guide}", stub.world
			local function flush() stub.advance(1) end
			for map, bounds in pairs(Polestar.MapFrames.era) do w.addMap(map, bounds) end
			stub.login()
			Polestar.Set("behavior.skipGrey", false)
			Polestar.Set("ui.shown", true)
			stub.fire("QUEST_LOG_UPDATE"); flush()
			E.SetGuide(id); stub.advance(3)
			local events = 0
			for _, name in ipairs({ "GUIDE_COMPLETED", "GUIDE_END", "GUIDE_CONTINUED" }) do
				Polestar.On(name, function(from) if from == id then events = events + 1 end end)
			end
			local function step(number)
				for i in ipairs(E.GetGuide().steps) do
					local n, hidden = E.StepNumber(i)
					if not hidden and n == number then return i end
				end
				error("Missing step " .. number)
			end
			local function state()
				local live, cs = E.GetLiveStep(), Polestar.CharState()
				return { live = live and E.StepNumber(live) or false, events = events, guide = E.GetGuideState(id),
					ended = E.GuideEnded(id), resume = E.EndedOpen(), done = cs.guideDone[id] or false }
			end
			${script}
		`,
	}).emitted[0];
}

function playing(live) {
	return { live, events: 0, guide: 'started', ended: false, resume: false, done: false };
}

test('Wetlands stays at step 1 after The Missing Diplomat in Stormwind (#7161)', () => {
	const out = play({
		guide: 'forever/alliance/06-wetlands', race: 'Human', cls: 'WARRIOR', level: 29,
		script: `
			w.moveTo(1453, 60, 62); flush()
			local r = { before = state() }
			for _, q in ipairs({ 1274, 1241, 1242 }) do
				w.accept(q, {}); flush(); w.turnIn(q); flush()
			end
			w.accept(1243, {}); flush()
			r.after = state()
			-- Reviewing an already finished step must not turn it into a new finish.
			for i, s in ipairs(E.GetGuide().steps) do
				if s.goals[1].quest == 1241 then E.Goto(i); flush(); r.view = E.GetStepIndex() == i end
			end
			stub.fire("QUEST_LOG_UPDATE"); flush()
			E.Goto(step(1)); flush()
			r.back = state()
			emit(r)
		`,
	});
	assert.deepEqual(out, { before: playing(1), after: playing(1), view: true, back: playing(1) });
});

test('Merchant Coast and Isha Awak leave earlier Barrens quests automated (#7241)', () => {
	const out = play({
		guide: 'forever/horde/04-the-barrens', race: 'Tauren', cls: 'WARRIOR', level: 25,
		before: 'w.complete({ 913 }); w.onQuest(874, {}); w.onQuest(884, {})',
		script: `
			E.SkipUpTo(step(20)); flush()
			local r = { before = state(), stop = E.GetGuide().steps[step(45)].title, total = E.StepTotal() }
			w.turnIn(874); flush(); w.accept(873, { 1 }); flush()
			r.taken = state()
			w.finish(873); flush(); w.turnIn(873); flush()
			r.handed = state()
			-- Talk to Jorn Skyseer and then Witch Doctor Jin'Zil. Only the addon
			-- may collect the reward and accept the next quest.
			w.calls = {}
			w.questProgress(3387, 884); flush()
			w.questDetail(3995, 1058); flush()
			r.calls = w.calls
			emit(r)
		`,
	});
	assert.deepEqual(out, {
		before: playing(20), stop: 'Merchant Coast', total: 47, taken: playing(20), handed: playing(20),
		calls: [['CompleteQuest', 884], ['GetQuestReward', 884, 0], ['AcceptQuest', 1058]],
	});
});

function arathi(cls, before, action) {
	return play({
		guide: 'forever/alliance/30-40/05-arathi-highlands', race: 'NightElf', cls, level: 38,
		before: `
			w.complete({ 337, 602, 511 })
			w.onQuest(514, {}); w.onQuest(512, { 1 }); w.onQuest(500, { 1 })
			w.onQuest(564, { 1 }); w.onQuest(540, { 1 })
			${before}
		`,
		script: `
			stub.party.join("Ana"); flush()
			E.SkipUpTo(step(27)); flush()
			local r = { total = E.StepTotal(), before = state() }
			${action}
			r.after = state()
			emit(r)
		`,
	});
}

test('Arathi party members stay on 27 of 55 whether Ironforge includes their class trainer or not', () => {
	for (const cls of ['WARRIOR', 'DRUID']) {
		const out = arathi(cls, '', `
			w.turnIn(514); flush(); w.accept(525, {}); flush(); w.accept(707, {}); flush()
		`);
		assert.deepEqual(out, { total: 55, before: playing(27), after: playing(27) }, cls);
	}
});

test("Arathi stays on 27 of 55 as A King's Tribute opens and closes the last Ironforge steps", () => {
	const out = arathi('WARRIOR', 'w.complete({ 686 }); w.onQuest(689, { 1 })', `
		w.finish(689); flush(); w.turnIn(689); flush()
		w.accept(700, {}); flush(); w.turnIn(700); flush()
	`);
	assert.deepEqual(out, { total: 55, before: playing(27), after: playing(27) });
});
