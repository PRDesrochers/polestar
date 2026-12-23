'use strict';
// #5145: a profession trainer's recipe tooltip is the recipe's spell (Forever's Blizzard_TrainerUI calls
// GameTooltip:SetTrainerService), so the gear upgrade line of the item it makes showed only once the recipe was
// bought. Hooks.TrainerLines reads that item (GetTrainerServiceItemLink) and Gear adds its upgrade line there too.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const ITEMS = `{
	[9001] = "1 20 15 2 4 3 str5 sta3 armor150",
	[9002] = "1 25 20 2 4 3 str10 sta4 armor170",
}`;

function hover(script) {
	return runAddon({
		stubs: ['stub_world.lua', 'stub_gear.lua'],
		before: `w = stub.world; g = stub.gear
			w.class, w.className, w.classID, w.level = "WARRIOR", "Warrior", 1, 30
			w.race, w.raceName, w.raceID, w.faction = "Troll", "Troll", 8, "Horde"
			-- Forever Leveling BiS scores the gear (Gear/FLB.lua).
			local scores = { [9001] = 80, [9002] = 100 }
			local function idOf(item) return type(item) == "number" and item or tonumber(tostring(item):match("item:(%d+)")) end
			ForeverLevelingBiS_API = {
				version = 2,
				OnChanged = function() end,
				ScoreItem = function(item) return scores[idOf(item)] end,
				GetGain = function(item)
					if idOf(item) == 9002 then gains = gains + 1; return 20 end
				end,
			}
			-- The trainer's rows: a rank (a spell, no item), then a recipe.
			trainer = { { name = "Journeyman Blacksmith" }, { name = "Steel Helm", item = "item:9002" } }
			gains, reads = 0, 0
			function IsTradeskillTrainer() return true end
			function GetTrainerServiceItemLink(i)
				reads = reads + 1
				return trainer[i] and trainer[i].item
			end
			function GameTooltip:NumLines() return #self.lines end
			-- A Spell tooltip: its lines, and no Item post-calls (TooltipDataHandler.lua).
			function GameTooltip:SetTrainerService(i)
				for _, fn in ipairs(self.hooks.OnTooltipCleared or {}) do fn(self) end
				self.item = nil
				self.lines = { trainer[i] and trainer[i].name }
				self.colors = {}
				if self.asItem then g.showTooltip(self, trainer[i].item) end
			end`,
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Gear/Gear.xml'] }],
		login: true,
		script: `G = Polestar.Gear
			Polestar.ItemDB.Register({ schema = 1, build = "test" }, ${ITEMS})
			g.equip(1, "item:9001")
			local function show(i) GameTooltip:SetTrainerService(i) return GameTooltip.lines end
			${script}`,
	}).emitted;
}

test('a trainer recipe shows the upgrade line of the item it makes (#5145)', () => {
	const [rank, recipe, again, bagItem] = hover(`emit(show(1)); emit(show(2)); emit(show(2)); emit(g.showTooltip(GameTooltip, "item:9002"))`);
	assert.deepEqual(Object.values(rank), ['Journeyman Blacksmith'], 'a rank makes no item: no line');
	const lines = Object.values(recipe);
	assert.equal(lines[0], 'Steel Helm');
	assert.deepEqual(lines.slice(1), Object.values(bagItem), 'same gain and scoring note as in bags');
	assert.match(lines[1], /^Polestar \| .*upgrade/);
	assert.deepEqual(Object.values(again), lines, 'hovering again adds it once');
});

test('hidden and Lite modes skip even the trainer lookup, and Gear honours its switches', () => {
	const [hidden, lite, count, off, disabled, noScoring, absent] = hover(`
		Polestar.SetHidden(true); emit(show(2)); Polestar.SetHidden(false)
		Polestar.SetLiteMode(true); emit(show(2)); Polestar.SetLiteMode(false)
		emit(reads)
		for _, k in ipairs({ "gear.tooltip", "gear.enabled", "gear.useFlbis" }) do
			Polestar.Set(k, false); emit(show(2)); Polestar.Set(k, true)
		end
		ForeverLevelingBiS_API = nil; emit(show(2))`);
	for (const row of [hidden, lite, off, disabled, noScoring, absent]) assert.deepEqual(Object.values(row), ['Steel Helm']);
	assert.equal(count, 0);
});

test('trainer recipes skip quest reward advice even for a reward item', () => {
	const [recipe, off, calls, bag] = hover(`
		local picks = 0
		G.ChoiceOf = function()
			picks = picks + 1
			return { quest = { name = "Quest" }, isPick = true, pick = { upgrade = true } }
		end
		emit(show(2))
		Polestar.Set("gear.tooltip", false)
		emit(show(2)); emit(picks); emit(g.showTooltip(GameTooltip, "item:9002"))`);
	assert.equal(calls, 0);
	assert.equal(Object.values(recipe).length, 3);
	assert.deepEqual(Object.values(off), ['Steel Helm']);
	assert.match(Object.values(bag)[0], /Best pick/);
});

test('a refresh keeps one set of lines and reuses the cached gain', () => {
	const [first, repeated, rebuilt, calls, item] = hover(`
		emit(#show(2))
		emit(Polestar.Hooks.OnTrainerTooltip(GameTooltip, 2))
		emit(#show(2)); emit(gains)
		GameTooltip.asItem = true; emit(show(2))`);
	assert.deepEqual([first, repeated, rebuilt, calls], [3, 0, 3, 1]);
	assert.equal(Object.values(item).length, 2, 'an Item post-call already added the lines');
});

test('a full item link reaches the scorer and the next hover reflects changed gear', () => {
	const [link, upgrade, downgrade, material] = hover(`
		trainer[2].item = "|cff1eff00|Hitem:9002:0:0:0:0:0:0:0|h[Steel Helm]|h|r"
		local seen, delta = nil, 20
		ForeverLevelingBiS_API.GetGain = function(item) seen = item; return delta end
		local row = show(2)
		emit(seen); emit(row[2])
		delta = -10; G.Invalidate("flbis"); emit(show(2)[2])
		trainer[2].item = "item:9003"
		g.items["item:9003"] = { classID = 7, equipLoc = "" }
		emit(#show(2))`);
	assert.match(link, /^\|cff1eff00\|Hitem:9002:.*\|h\[Steel Helm\]\|h\|r$/);
	assert.match(upgrade, /upgrade/);
	assert.match(downgrade, /downgrade/);
	assert.equal(material, 1);
});

test('non-profession services, unreadable indices and forbidden tooltips skip the lookup', () => {
	const [spell, secret, forbidden, reads] = hover(`
		function IsTradeskillTrainer() return false end
		emit(#show(2))
		function IsTradeskillTrainer() return true end
		g.secret[2] = true; emit(#show(2)); g.secret[2] = nil
		function GameTooltip:IsForbidden() return true end
		emit(#show(2)); emit(reads)`);
	assert.deepEqual([spell, secret, forbidden, reads], [1, 1, 1, 0]);
});

test('headers, missing, invalid and secret links and unavailable APIs give no advice', () => {
	const counts = hover(`
		emit(#show(0))
		for _, link in ipairs({ "", "spell:9002", "item:0", false }) do
			trainer[2].item = link; emit(#show(2))
		end
		trainer[2].item = "item:9002"; g.secret["item:9002"] = true; emit(#show(2))
		g.secret["item:9002"] = nil
		GetTrainerServiceItemLink = function() error("missing service") end; emit(#show(2))
		GetTrainerServiceItemLink = nil; emit(#show(2)); emit(gains)`);
	assert.deepEqual(counts, [0, 1, 1, 1, 1, 1, 1, 1, 0]);
});
