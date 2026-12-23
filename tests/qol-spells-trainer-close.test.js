'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const FILES = {
	name: 'Polestar',
	files: ['Core/Init.lua', 'Core/Compat.lua', 'Theme/Theme.xml', 'QoL/QoL.lua', 'QoL/Spells.lua', 'UI/UI.lua', 'UI/SpellCards.lua'],
};

const SETUP = `
	local q, S = stub.qol, Polestar.QoL.Spells
	local best, cursor = 2, nil
	local bar = { { "spell", 139 }, { "macro", 9 }, { "item", 18875 } }
	local cards, scans = {}, 0
	C_ActionBar = nil
	HasAction = function(slot) return bar[slot] ~= nil end
	GetActionInfo = function(slot)
		local b = bar[slot]
		if b then return b[1], b[2] end
	end
	S.RankOf = function(id) return id == 139 and 2 or 3 end
	Polestar.QoL.Client.SpellName = function() return "Renew" end
	S.BookBest = function()
		scans = scans + 1
		return { Renew = { id = best == 2 and 139 or 6074, rank = best } }
	end
	C_Spell = nil
	PickupSpell = function(id) cursor = id end
	GetCursorInfo = function() return cursor and "spell" or nil end
	PlaceAction = function(slot)
		local old = bar[slot][2]
		bar[slot] = { "spell", cursor }
		cursor = old
	end
	ClearCursor = function() cursor = nil end
	Polestar.On("OLD_RANKS", function(n) if n then cards[#cards + 1] = n end end)
	local open, close = q.openTrainer, q.closeTrainer
	local function learn()
		best = 3
		stub.fire("LEARNED_SPELL_IN_TAB")
		stub.fire("SPELLS_CHANGED")
	end
	local function tick() stub.advance(2) end
`;

function run(script, loginDelay = 7) {
	return runAddon({
		stubs: ['stub_qol.lua'], addons: [FILES], login: true,
		script: SETUP + `stub.advance(${loginDelay})\nscans = 0\n` + script,
	}).emitted;
}

test('trainer bursts show one notice after closing and never touch action buttons unprompted', () => {
	assert.deepEqual(run(`
		open(); learn(); tick(); emit(#cards); emit(bar[1][2])
		close(); tick(); emit(#cards); emit(cards[1].spells[1].bestId); emit(bar[1][2])
		stub.fire("SPELLS_CHANGED"); tick(); emit(#cards)
		S.Upgrade(); emit(bar[1][2]); emit(bar[2][2]); emit(bar[3][2])
	`), [0, 139, 1, 6074, 139, 1, 6074, 9, 18875]);
});

test('trainer close in combat waits; reopening before the timer also waits', () => {
	assert.deepEqual(run(`
		open(); learn(); q.combat(true); close(); tick(); emit(#cards)
		q.combat(false); open(); tick(); emit(#cards)
		close(); tick(); emit(#cards); emit(bar[1][2])
	`), [0, 0, 1, 139]);
});

test('ordinary learning remains automatic; /polestar ranks rescans and respects downranking', () => {
	assert.deepEqual(run(`
		learn(); tick(); emit(#cards)
		SlashCmdList.POLESTAR("ranks"); emit(#cards)
		S.Keep(139); SlashCmdList.POLESTAR("ranks"); emit(#cards); emit(bar[1][2])
	`), [1, 2, 2, 139]);
});

test('switching reminders off suppresses a pending trainer prompt', () => {
	assert.deepEqual(run(`
		open(); learn(); Polestar.Set("qol.oldRanks", false); close(); tick(); emit(#cards)
		SlashCmdList.POLESTAR("ranks"); emit(#cards)
		Polestar.Set("qol.oldRanks", true); SlashCmdList.POLESTAR("ranks"); emit(#cards)
	`), [0, 0, 1]);
});

test('login during training waits for both gates, even when lockdown clears just after the event', () => {
	assert.deepEqual(run(`
		open()
		learn()
		stub.advance(7)
		emit(#cards)
		q.combat(true)
		close()
		tick()
		emit(#cards)
		stub.fire("PLAYER_REGEN_ENABLED")
		stub.inCombat = false
		tick()
		emit(#cards)
	`, 0), [0, 0, 1]);
});

test('a spellbook burst keeps one timer and scans once a second after the last change', () => {
	assert.deepEqual(run(`
		local before = #stub.timers
		for i = 1, 50 do learn() end
		emit(#stub.timers - before)
		stub.advance(0.75)
		learn()
		stub.advance(0.5)
		emit(scans)
		stub.advance(0.6)
		emit(scans)
		emit(#cards)
	`), [1, 0, 1, 1]);
});

test('a card waiting behind another notice rechecks training and combat before appearing', () => {
	assert.deepEqual(run(`
		local toast = { current = { kind = "levelUp" } }
		Polestar.UI.ClassToast = toast
		toast.ShowCard = function(m) toast.current = m; return true end
		learn()
		tick()
		emit(toast.current.kind)
		open()
		toast.current = nil
		Polestar.Fire("HEADS_UP_HIDDEN")
		tick()
		emit(toast.current == nil)
		q.combat(true)
		close()
		tick()
		emit(toast.current == nil)
		q.combat(false)
		tick()
		emit(toast.current and toast.current.kind)
		emit(#Polestar.Errors())
	`), ['levelUp', true, true, 'oldRanks', 0]);
});

test('manual checks show help and replies, never scan in combat, and clear the upgraded card at a trainer', () => {
	assert.deepEqual(run(`
		local function reply(command, text)
			local before = #stub.messages
			SlashCmdList.POLESTAR(command)
			emit(table.concat(stub.messages, " ", before + 1):find(text, 1, true) ~= nil)
		end
		reply("help", "Check action bars for older spell ranks")
		reply("ranks", "No action-bar spells eligible for a rank upgrade.")
		Polestar.Set("qol.oldRanks", false)
		reply("ranks", "Old rank cards are off.")
		Polestar.Set("qol.oldRanks", true)
		open()
		learn()
		q.combat(true)
		scans = 0
		reply("ranks", "Try /polestar ranks again after combat.")
		emit(scans)
		emit(#cards)
		q.combat(false)
		local toast = {}
		Polestar.UI.ClassToast = toast
		toast.ShowCard = function(m) toast.current = m; return true end
		toast.Hide = function() toast.current = nil end
		SlashCmdList.POLESTAR("ranks")
		emit(bar[1][2])
		toast.current.act.run()
		emit(bar[1][2])
		emit(toast.current == nil)
		emit(#Polestar.Errors())
	`), [true, true, true, true, 0, 0, 139, 6074, true, 0]);
});

test('the client skill-line event alone schedules a check, unless reminders are off', () => {
	assert.deepEqual(run(`
		best = 3
		stub.fire("LEARNED_SPELL_IN_SKILL_LINE", 6074, 2, false)
		tick()
		emit(#cards)
		Polestar.Set("qol.oldRanks", false)
		local before = #stub.timers
		learn()
		emit(#stub.timers - before)
	`), [1, 0]);
});
