'use strict';
// #5587: the route moves on once a step's required goals are done, even with its optional goals still open. Optional
// work of a quest in the log is said as the route passes it (the "Skipped" notice, STEP_SKIPPED), never silently:
// "“Kobold Camp Cleanup”  ·  Optional, still open: Kobold Vermin". Optional work of no quest, or of a quest
// the player never took, passes quietly. Real Engine against the stub world (tests/helpers/play-guide.js).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { playGuide } = require('./helpers/play-guide');
const { runAddon } = require('./helpers/lua');
const { TEST_PACK } = require('./helpers/packs');

function pass(lines) {
	const out = playGuide(lines, `w.accept(7, { { text = "Kobold Vermin slain", required = 10 } })
		stub.fire("QUEST_LOG_UPDATE")
		local said = {}
		Polestar.On("STEP_SKIPPED", function(_, _, skips)
			for _, k in ipairs(skips) do said[#said + 1] = (k.title or "") .. " | " .. (k.text or "") end
		end)
		snap()
		E.ToggleGoal(1, 2)
		snap()
		emit({ said = said })`);
	return { before: out[0].live, after: out[1].live, said: Object.values(out[2].said || {}) };
}

test('the route passing open optional work of a quest in the log says so (#5587)', () => {
	const out = pass(['step Marshal', '  accept 7', '  task "Talk to the guards"', '  kill 6 quest 7 optional', 'step Back', '  turnin 7']);
	assert.equal(out.before, 1, 'the route starts on the step with the optional kills');
	assert.equal(out.after, 2, 'and moves on with them still open');
	assert.deepEqual(out.said, ['Kobold Camp Cleanup | Optional, still open: Kobold Vermin']);
});

test('optional work of no quest passes quietly', () => {
	const out = pass(['step Marshal', '  accept 7', '  task "Talk to the guards"', '  kill 6 optional', 'step Back', '  turnin 7']);
	assert.equal(out.after, 2);
	assert.deepEqual(out.said, []);
});

test('optional work a later step comes back for passes quietly', () => {
	const out = pass(['step Marshal', '  accept 7', '  task "Talk to the guards"', '  kill 6 quest 7 optional', 'step Back', '  kill 6 quest 7', '  turnin 7']);
	assert.equal(out.after, 2);
	assert.deepEqual(out.said, []);
});

const WORK = ['step Marshal', '  accept 7 optional', '  task "Talk to the guards"', '  kill 6 quest 7 optional',
	'step Walk', '  task "Go back"', 'step Back', '  turnin 7 optional', '  task "Speak to the marshal"'];
const LOG = 'w.onQuest(7, { { text = "Kobold Vermin slain", required = 10 } })';
function notices(action, before = LOG, lines = WORK) {
	const [result] = playGuide(lines, `
		local said = {}
		Polestar.On("STEP_SKIPPED", function(_, _, skips)
			for _, k in ipairs(skips) do
				if k.reason == "optional" then said[#said + 1] = k.text end
			end
		end)
		assert(E.GetLiveStep() == 1)
		${action}
		stub.advance(0.5)
		emit({ live = E.GetLiveStep(), said = said })
	`, before);
	assert.notEqual(result.live, 1);
	return Object.values(result.said);
}

test('a quest never accepted, completed work and player skips are silent', () => {
	assert.deepEqual(notices('E.ToggleGoal(1, 2)', ''), []);
	for (const action of ['w.finish(7)', 'E.ToggleGoal(1, 3)', 'E.SkipGoal(1, 3)', 'E.SkipQuest(7)']) {
		assert.deepEqual(notices(action + '; E.ToggleGoal(1, 2)'), [], action);
	}
	assert.deepEqual(notices('E.Skip()'), []);
});

test('a route jump announces a quest once, a manual skip across the same steps stays quiet', () => {
	const lines = ['step Start', '  accept 7 optional', '  task "Leave"', 'step Camp',
		'  kill 6 quest 7 optional', '  kill 6 quest 7 optional', 'step Back', '  task "Go back"', '  turnin 7 optional'];
	assert.deepEqual(notices('E.ToggleGoal(1, 2)', LOG, lines), ['Optional, still open: Kobold Vermin']);
	assert.deepEqual(notices('E.ToggleGoal(1, 2)', '', lines), []);
	for (const action of ['E.Skip()', 'E.SkipUpTo(3)']) assert.deepEqual(notices(action, LOG, lines), [], action);
});

test('an optional goal dismissed on a later step does not count as another visit', () => {
	const lines = [...WORK.slice(0, 6), '  kill 6 quest 7 optional', ...WORK.slice(6)];
	assert.deepEqual(notices('E.SkipGoal(2, 2); E.ToggleGoal(1, 2)', LOG, lines), ['Optional, still open: Kobold Vermin']);
});

test('a held notice is still relevant when the player returns to the live step', () => {
	for (const action of ['', 'w.abandon(7)', 'w.finish(7)', 'E.SkipGoal(1, 3)', 'E.SkipQuest(7)']) {
		const said = notices(`E.LookAt(3); E.ToggleGoal(1, 2)
			assert(E.GetLiveStep() == 2 and #said == 0)
			${action}
			stub.advance(0.5)
			E.LookAt(2)`);
		assert.deepEqual(said, action ? [] : ['Optional, still open: Kobold Vermin'], action);
	}
});

test('no repeat on retracing a step, reopening the guide or passing a hand-in that is not ready', () => {
	assert.deepEqual(notices(`E.ToggleGoal(1, 2)
		E.ToggleGoal(1, 2)
		E.ToggleGoal(1, 2)
		E.SetGuide(E.GetGuide().id)
		stub.advance(1)
		E.ToggleGoal(2, 1)
		E.ToggleGoal(3, 2)`), ['Optional, still open: Kobold Vermin']);
	assert.deepEqual(notices('w.finish(7); E.ToggleGoal(1, 2); E.ToggleGoal(2, 1); E.ToggleGoal(3, 2)'), ['Optional, not handed in']);
});

function windowNotice(script, saved = '') {
	return runAddon({
		stubs: ['stub_world.lua'],
		addons: ['Polestar', 'Polestar_Skins'],
		saved: { Polestar: saved },
		script: `
			${TEST_PACK}
			local P, w = Polestar, stub.world
			local E, T, GF = P.Engine, P.Theme, P.UI.GuideFrame
			w.onQuest(706, { { text = "Black Drake's Heart", required = 1 } }, "Fiery Blaze Enchantments")
			P.RegisterGuide({ id = "test/optional", pack = "test", title = "Test", minLevel = 1, maxLevel = 60,
				steps = {
					{ goals = { { t = "task", text = "Go on" },
						{ t = "collect", quest = 706, item = 4612, itemName = "Black Drake's Heart", oi = 1, optional = true } } },
					{ goals = { { t = "task", text = "Go back" } } },
				},
			})
			local events = 0
			P.On("STEP_SKIPPED", function() events = events + 1 end)
			stub.login()
			if not E.GetGuide() then E.SetGuide("test/optional") end
			stub.fire("QUEST_LOG_UPDATE")
			stub.advance(1)
			local function pass()
				assert(E.GetLiveStep() == 1)
				stub.messages = {}
				E.ToggleGoal(1, 1)
				stub.advance(0.5)
				assert(E.GetLiveStep() == 2)
			end
			${script}`,
	}).emitted;
}

test('the hidden guide respects Chat messages and prints once', () => {
	for (const on of [true, false]) {
		const [lines] = windowNotice(`
			P.Set("ui.shown", false)
			P.Set("ui.chatMessages", ${on})
			pass()
			stub.fire("QUEST_LOG_UPDATE")
			stub.advance(1)
			emit(stub.messages)`);
		assert.equal(Object.values(lines).length, on ? 1 : 0);
		if (on) assert.match(lines[0], /: “Fiery Blaze Enchantments”: Optional, still open: Black Drake's Heart$/);
	}
});

test('the visible guide shows the optional objective across layouts, then clears it', () => {
	const [out] = windowNotice(`
		P.Set("ui.shown", true)
		pass()
		local b = T.GuideParts().banner
		local out = { messages = stub.messages, text = {} }
		for _, atlas in ipairs({ false, true }) do
			if atlas then T.SetLayout("atlas"); assert(T.LayoutId() == "atlas") end
			for _, compact in ipairs({ false, true }) do
				P.Set("ui.compact", compact)
				GF.Layout()
				assert(b:IsShown() and b:GetHeight() >= b.Text:GetStringHeight())
				out.text[#out.text + 1] = b.Text:GetText()
			end
		end
		stub.advance(21)
		out.cleared = GF.BannerNotice() ~= "skipped"
		emit(out)`);
	assert.equal(out.cleared, true);
	assert.equal(Object.values(out.messages).length, 0);
	assert.equal(out.text.length, 4);
	for (const text of out.text) assert.match(text, /Fiery Blaze Enchantments.*Optional, still open: Black Drake's Heart/);
});

test('placing a saved guide past optional work on reload raises no notice', () => {
	const [result] = windowNotice(`
		stub.fire("QUEST_LOG_UPDATE")
		stub.advance(5)
		emit({ live = E.GetLiveStep(), events = events })`,
	`PolestarCharDB = { schema = 1, tabs = { "test/optional" }, activeTab = 1,
		manual = { ["test/optional"] = { ["1:1"] = "tick" } } }`);
	assert.deepEqual(result, { live: 2, events: 0 });
});

test('pausing, hiding Polestar or disabling quest log notices suppresses optional reminders', () => {
	for (const mute of ['P.SetPaused(true)', 'P.SetHidden(true)', 'P.Set("guideWindow.questLogNotices", false)']) {
		const [result] = windowNotice(`
			${mute}
			pass()
			emit({ events = events, messages = stub.messages })`);
		assert.deepEqual(result, { events: 0, messages: {} }, mute);
	}
});

test('dropping the quest clears its banner even while the next step stays open', () => {
	const [result] = windowNotice(`
		P.Set("ui.shown", true)
		pass()
		assert(GF.BannerNotice() == "skipped")
		w.abandon(706)
		stub.advance(1)
		emit({ live = E.GetLiveStep(), skipped = GF.BannerNotice() == "skipped" })`);
	assert.deepEqual(result, { live: 2, skipped: false });
});
