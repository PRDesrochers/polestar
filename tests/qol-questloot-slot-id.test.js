'use strict';
// QuestLoot.Scan (QoL/QuestLoot.lua) reads each bag slot's item id only (Client.SlotID, C_Container.GetContainerItemID)
// instead of the whole info table. The quest-loot state must stay what it was: the test runs the same random bag
// changes once with the id read and once with an id taken from the info table (what the scan read before), and
// compares the item on the button, the arrival numbers and the clicked items after every scan.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const FILES = { name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Theme/Theme.xml', 'QoL/QoL.xml'] };

function run(body) {
	return runAddon({
		stubs: ['stub_qol.lua'],
		addons: [FILES],
		login: true,
		script: `
local q, P = stub.qol, Polestar
local QL, Client = P.QoL.QuestLoot, P.QoL.Client
local reads = { info = 0, id = 0 }
do
	local info = C_Container.GetContainerItemInfo
	C_Container.GetContainerItemInfo = function(...) reads.info = reads.info + 1; return info(...) end
	C_Container.GetContainerItemID = function(bag, slot)
		reads.id = reads.id + 1
		local s = q.bags[bag] and q.bags[bag].slots[slot]
		return s and s.itemID
	end
end
-- Quests: item i starts quest 1000 + i for i = 1 to 12, takeable while allowed[quest].
local allowed, starts = {}, {}
P.QuestDB = {
	IsLoaded = function() return true end,
	PlayerContext = function(_, ctx) ctx.level = 20; return ctx end,
	CheckAvailable = function(questID) return allowed[questID] == true end,
	StartedBy = function(id) return starts[id] end,
}
${body}`,
	}).emitted;
}

test('the item on the button and the quest-loot state are the same after every scan', () => {
	const [out] = run(`
for id = 1, 14 do
	q.items[id] = { name = "I" .. id, quality = 1, minLevel = (id % 5 == 0) and 30 or 1, questID = (id <= 8) and (1000 + id) or nil }
	if id > 8 and id <= 12 then starts[id] = { 2000 + id } end
end
local function oldID(bag, slot) local i = Client.SlotInfo(bag, slot); return i and i.itemID end
local newID = Client.SlotID
local function trace(mode, seed)
	Client.SlotID = mode == "old" and oldID or newID
	P.QoL.State().questLoot = nil
	for bag = 0, 5 do q.bags[bag].slots = {} end
	q.bags[1].size = 16
	QL.Scan()
	reads.info, reads.id = 0, 0
	local function rnd(n) seed = seed * 16807 % 2147483647; return seed % n + 1 end
	local log = {}
	for step = 1, 300 do
		-- A bag change: a few slots filled with some of the 14 items (stacks repeat), some emptied; quests come
		-- and go; now and then the button's item is clicked.
		for _ = 1, 1 + rnd(3) do
			local bag, slot = rnd(2) - 1, rnd(16)
			if rnd(3) == 1 then q.bags[bag].slots[slot] = nil else q.addItem(bag, slot, rnd(14), rnd(3)) end
		end
		for i = 1, 12 do if rnd(8) == 1 then allowed[1000 + i] = not allowed[1000 + i]; allowed[2000 + i] = not allowed[2000 + i] end end
		local cur, quest = QL.Current()
		if cur and rnd(6) == 1 then QL.Used(cur) else QL.Scan() end
		local s = P.QoL.State().questLoot
		local seen, used = {}, {}
		for id = 1, 14 do seen[#seen + 1] = s.seen[id] or 0; used[#used + 1] = s.used[id] and 1 or 0 end
		local c, cq = QL.Current()
		log[#log + 1] = (c or 0) .. ":" .. (cq or 0) .. ":" .. table.concat(seen, ",") .. ":" .. table.concat(used, ",") .. ":" .. s.seq
	end
	return log, reads.info, reads.id
end
local oldLog, oldInfo, oldIds = trace("old", 7)
for k in pairs(allowed) do allowed[k] = nil end
local newLog, newInfo, newIds = trace("new", 7)
local diff, picked = 0, 0
for i = 1, #oldLog do
	if oldLog[i] ~= newLog[i] then diff = diff + 1 end
	if not oldLog[i]:match("^0:") then picked = picked + 1 end
end
emit({ n = #oldLog, diff = diff, picked = picked, oldInfo = oldInfo, oldIds = oldIds, newInfo = newInfo, newIds = newIds })`);
	assert.equal(out.n, 300);
	assert.equal(out.diff, 0);
	assert.ok(out.picked > 30, 'the button has an item in enough scans: ' + out.picked);
	assert.ok(out.oldInfo > 0);
	assert.equal(out.newInfo, 0);
	assert.equal(out.newIds, out.oldInfo, 'one id read per slot where the info table was read');
});

test('a client without GetContainerItemID falls back to the info table', () => {
	const [out] = run(`
q.items[1] = { name = "Note", quality = 1, questID = 1001 }
allowed[1001] = true
q.addItem(0, 3, 1)
QL.Scan()
local withCall = QL.Current()
C_Container.GetContainerItemID = nil
reads.info = 0
QL.Scan()
local without, infoReads = QL.Current(), reads.info
emit({ withCall = withCall or false, without = without or false, infoReads = infoReads })`);
	assert.equal(out.withCall, 1);
	assert.equal(out.without, 1);
	assert.ok(out.infoReads > 0);
});

test('unreadable and empty slots never reach item lookups, including on the info fallback', () => {
	const [out] = run(`
local secret = setmetatable({}, { __index = function() error("read secret info") end })
issecretvalue = function(v) return v == secret or v == 77 end
local ids = { [2] = 77, [3] = 0, [4] = "bad", [5] = 1 }
local seen = {}
Client.ItemMinLevel = function(id) seen[#seen + 1] = id; return 1 end
allowed[1001] = true
starts[1] = { 1001 }
C_Container.GetContainerItemID = function(_, slot) return ids[slot] end
C_Container.GetContainerItemInfo = function() error("unexpected info read") end
QL.Scan()
local first = QL.Current()
C_Container.GetContainerItemID = nil
C_Container.GetContainerItemInfo = function(_, slot)
	if slot == 1 then return secret end
	return { itemID = ids[slot] }
end
QL.Scan()
emit({ first, QL.Current(), seen })`);
	assert.deepEqual(out, [1, 1, [1, 1]]);
});

test('a hidden level cannot mark a slot as plain before its starter data arrives', () => {
	const [out] = run(`
local ids = {}
P.QuestDB.QuestIds = function() return ids end
q.items[1] = { name = "Note", minLevel = 7 }
q.addItem(0, 1, 1)
issecretvalue = function(v) return v == 7 end
QL.Scan()
local before = QL.Current()
issecretvalue = nil
q.items[1].questID = 1001
allowed[1001] = true
QL.Scan()
emit({ before or false, QL.Current() or false, reads.info })`);
	assert.deepEqual(out, [false, 1, 0]);
});
