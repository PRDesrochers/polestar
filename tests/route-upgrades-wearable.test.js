'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

test('route upgrades can limit both scopes to currently wearable items without changing the route list', () => {
	const [result] = runAddon({ addons: ['Polestar'], stubs: ['stub_world.lua'], script: `
		stub.world.level = 20
		stub.login()
		local ns = Polestar
		local function item(id, minLevel)
			return { item = id, name = "Item " .. id, minLevel = minLevel, delta = 1 }
		end
		local reach = { item(1, 20), item(2, 21), item(3, nil) }
		local all = { reach[1], reach[2], reach[3], item(4, 40) }
		ns.Gear.RouteUpgrades = function(showAll)
			return showAll and all or reach, { total = 4, reach = 3 }
		end
		SlashCmdList.POLESTAR("upgrades")
		local frame = PolestarUpgrades
		local function rows()
			local ids = {}
			for _, row in ipairs(frame.rows) do
				if row:IsShown() then ids[#ids + 1] = row.psUpgrade.item end
			end
			return table.concat(ids, ",")
		end
		local initial = rows()
		assert(frame.Switch.Label:GetText() == "Show full route (4)")
		frame.Wearable:GetScript("OnClick")(frame.Wearable)
		local filtered = rows()
		assert(frame.Switch.Label:GetText() == "Show full route")
		frame.Switch:GetScript("OnClick")(frame.Switch)
		local full = rows()
		assert(frame.Switch.Label:GetText() == "Within reach")
		-- The client can still return 20 while the event reports 21.
		stub.fire("PLAYER_LEVEL_UP", 21)
		local levelUp = rows()
		frame.Wearable:GetScript("OnClick")(frame.Wearable)
		assert(frame.Switch.Label:GetText() == "Within reach (3)")
		emit({ initial = initial, filtered = filtered, full = full, levelUp = levelUp,
			allLevels = rows(), cacheIntact = #reach == 3 and #all == 4 })
	` }).emitted;
	assert.deepEqual(result, {
		initial: '1,2,3', filtered: '1', full: '1', levelUp: '1,2',
		allLevels: '1,2,3,4', cacheIntact: true,
	});
});

test('route gear distinguishes an uncached required level from a known zero and refreshes on item data', () => {
	const [result] = runAddon({
		addons: ['Polestar'], stubs: ['stub_world.lua', 'stub_gear.lua'],
		before: 'stub.world.level = 20',
		login: true,
		script: `
			local ns, g = Polestar, stub.gear
			ForeverLevelingBiS_API = {
				version = 2,
				GetGain = function() return 1 end,
				ScoreItem = function() return 1 end,
			}
			g.defineItem("item:9001", { equipLoc = "INVTYPE_HEAD", cached = false })
			g.defineItem("item:9002", { equipLoc = "INVTYPE_HEAD", minLevel = 0 })
			-- A warrior's plate proficiency at 40 is only a floor on the item requirement.
			g.defineItem("item:9003", { equipLoc = "INVTYPE_HEAD", subclassID = 4, minLevel = 10 })
			g.defineItem("item:9004", { equipLoc = "INVTYPE_HEAD", subclassID = 4, cached = false })
			ns.RoutePlan.Ahead = function() return { dungeons = { "test" } } end
			ns.Dungeons = {
				Meta = function() return {} end,
				Get = function() return { name = "Test" } end,
				Bosses = function() return { { loot = { 9001, 9002, 9003, 9004 } } } end,
			}
			ns.Gear.Invalidate("items")
			ns.UI.ShowUpgrades(false)
			local f = PolestarUpgrades
			local function rows()
				local ids = {}
				for _, row in ipairs(f.rows) do
					if row:IsShown() then ids[#ids + 1] = row.psUpgrade.item end
				end
				return table.concat(ids, ",")
			end
			local initial = rows()
			stub.RunScript(f.Wearable, "OnClick")
			local filtered = rows()
			g.defineItem("item:9001", { equipLoc = "INVTYPE_HEAD", minLevel = 20 })
			stub.fire("GET_ITEM_INFO_RECEIVED", 9001, true)
			local refreshed = rows()
			stub.world.setLevel(40)
			emit({ initial = initial, filtered = filtered, refreshed = refreshed, plate = rows() })
		`,
	}).emitted;
	assert.deepEqual(result, {
		initial: '9001,9002,9003,9004', filtered: '9002', refreshed: '9001,9002', plate: '9001,9002,9003',
	});
});

test('the wearable filter keeps empty, loading and missing-guide states distinct', () => {
	runAddon({ addons: ['Polestar'], stubs: ['stub_world.lua'], login: true, script: `
		local ns = Polestar
		local meta = { total = 14, reach = 13 }
		local reach = {}
		for i = 1, 13 do reach[i] = { item = i, minLevel = 60 } end
		ns.Gear.RouteUpgrades = function() return reach, meta end
		ns.UI.ShowUpgrades(false)
		local f = PolestarUpgrades
		ns.Widgets.ScrollTo(f.List, 100)
		assert(f.List:GetVerticalScroll() > 0)
		stub.RunScript(f.Wearable, "OnClick")
		assert(f.List:GetVerticalScroll() == 0)
		assert(not f.List:IsShown() and f.Switch:IsShown() and f.Wearable:IsShown())
		assert(f.Hint:GetText() == "No upgrades you can wear now in this part of your route.")
		meta.pending = true
		ns.Fire("GEAR_UPDATED")
		assert(f.Hint:GetText() == "Loading item data for your route…")
		reach, meta = {}, { noGuide = true }
		ns.Fire("GUIDE_CHANGED")
		assert(not f.Wearable:IsShown() and not f.Switch:IsShown())
		assert(f.Hint:GetText() == "Open a guide to see the upgrades ahead on your route.")
		meta = { total = 0, reach = 0 }
		ns.Fire("GEAR_UPDATED")
		stub.RunScript(f.Wearable, "OnClick")
		assert(not f.Wearable:IsShown())
		assert(f.Hint:GetText() == "Nothing ahead on your route beats what you wear.")
	` });
});
