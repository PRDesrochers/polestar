-- Optional quest sources from the player's running Forever Leveling BiS.
-- Public API v6: https://github.com/thunder426/ForeverLevelingBiS-API
-- The optional dependency loads before Polestar. Without it, leave no
-- reader, cache or listener behind when Free mode loads.
local ns = Polestar
local function api()
	local t = rawget(_G, "ForeverLevelingBiS_API")
	if type(t) ~= "table" then return end
	local version = rawget(t, "version")
	if type(version) == "number" and version >= 6 then return t end
end
if not api() then return end

local Wish = {}
ns.FreeWish = Wish

-- Treat the API's records as plain data. A changed field or a failing
-- method must never pass a bad ID on to a client function.
local function field(t, key)
	if type(t) == "table" then return rawget(t, key) end
end

local function recordID(row)
	local id = field(row, "id")
	if type(id) == "number" and id > 0 and id <= 2147483647 and id % 1 == 0 then return id end
end

local function ask(fn, ...)
	if type(fn) ~= "function" then return end
	local ok, rows = pcall(fn, ...)
	if ok and type(rows) == "table" then return rows end
end

local function addItems(items, set)
	if type(items) ~= "table" then return end
	for _, e in ipairs(items) do
		local id = recordID(e)
		if id then set[id] = true end
	end
end

local listening, cached, reader
local function read(t)
	local lists = field(t, "GetWishLists")
	local all = type(lists) == "function"
	local get = all and lists or field(t, "GetWishList")
	if listening == t and cached and get == reader then return cached end
	local rows = ask(get)
	if not rows then return end
	local set, ids = {}, {}
	if all then
		for _, list in ipairs(rows) do addItems(field(list, "items"), set) end
	else
		addItems(rows, set)
	end
	for id in pairs(set) do ids[#ids + 1] = id end
	table.sort(ids)
	-- Without a working listener, read fresh IDs on the next plan.
	local onChange = field(t, "OnWishListChanged")
	if listening ~= t and type(onChange) == "function" then
		local ok, result = pcall(onChange, function()
			if api() ~= t then return end
			cached = nil
			if ns.Get("free.wishlist") then Wish.Changed() end
		end)
		if ok and result ~= false then listening = t end
	end
	if listening == t then cached, reader = ids, get end
	return ids
end

-- Whether the character has the item already: in the bags or the bank, or worn.
-- (Forever Leveling BiS takes an item off its lists once it is got; this also
-- covers one already had when it was starred.)
local function owned(id)
	local K = ns.Compat
	if K.GetItemCount and (K.GetItemCount(id, true) or 0) > 0 then return true end
	if K.IsItemEquipped and K.IsItemEquipped(id) then return true end
	return false
end

-- Only unowned items affect a plan. The signature also tracks a change
-- in bag contents when the list itself has not changed yet.
function Wish.Items()
	local t = api()
	if not t or ns.Get("free.wishlist") ~= true then return end
	local ids = read(t)
	if not ids then return end
	local out = {}
	for _, id in ipairs(ids) do
		if not owned(id) then out[#out + 1] = id end
	end
	return out
end

-- An item's name in the client's language: the client's (an item it has
-- cached), else a pack name while Polestar shows another language, else the
-- Codex's.
local function itemName(id, item)
	local N = ns.Names
	if N and N.Localised() then
		local name = ns.Compat.GetItemName(id) or N.Cached("item", id)
		if name then return name end
	end
	return item.name or ("#" .. id)
end

-- The quests the Codex gives item `id` from -> { questID, ... }.
local function codexQuests(item)
	local out = {}
	for _, src in ipairs(item and type(item.sources) == "table" and item.sources or {}) do
		local q = src.type == "quest" and tonumber(src.quest)
		if q then out[#out + 1] = q end
	end
	return out
end

-- Only ask for a live quest source when the Codex has none for this item.
local function apiQuests(id, out)
	local sources = ask(field(api(), "GetSources"), id)
	if not sources then return end
	for _, src in ipairs(sources) do
		local q = field(src, "type") == "quest" and recordID(src)
		if q then out[#out + 1] = q end
	end
end

function Wish.Quests(ids)
	local C, out = ns.Codex, {}
	for _, id in ipairs(ids) do
		local item = C.Item(id)
		local quests = codexQuests(item)
		if #quests == 0 then apiQuests(id, quests) end
		local name = item and itemName(id, item) or ns.Compat.GetItemName(id) or ("#" .. id)
		for _, q in ipairs(quests) do
			local list = out[q] or {}
			out[q] = list
			if #list == 0 or list[#list].id ~= id then list[#list + 1] = { id = id, name = name } end
		end
	end
	return out
end

local Lookup, L = ns.Lookup, ns.L
local format, concat, sort = string.format, table.concat, table.sort

-- A quest's title in the client's language: the client's, else a learned or
-- pack name while Polestar shows another language, else the Codex's.
function Wish.Title(q, rec)
	local N = ns.Names
	return ns.Compat.GetQuestTitle(q) or (N and N.Localised() and N.Cached("quest", q)) or (rec and rec.title) or ("#" .. q)
end

function Wish.Names(items)
	local names = {}
	for i, it in ipairs(items) do names[i] = it.name end
	return concat(names, ", ")
end

-- Whether quest rec is closed for good: one of its `closedBy` (a breadcrumb's
-- target, an exclusive quest's other) held or done (#1996).
local function closedForGood(rec)
	local K = ns.Compat
	for _, by in ipairs(rec.closedBy or {}) do
		if K.IsOnQuest(by) or K.IsQuestCompleted(by) then return true end
	end
	return false
end

-- Whether the character's standing with quest rec's faction falls short of
-- the one its giver asks (`repFaction`, `repStanding`; as Lookup's repGate,
-- neutral when the client does not say).
local function repShort(rec)
	local gate = rec.acceptRep
	if gate then
		local standing, value, base = ns.Compat.GetFactionStanding(gate.faction)
		if not standing or standing < gate.standing or
			(standing == gate.standing and gate.points and value - base < gate.points) then return true end
	end
	if not (rec.repFaction and rec.repStanding) then return false end
	local have = tonumber((ns.Compat.GetFactionStanding(rec.repFaction))) or 4
	return have < rec.repStanding
end

local function unavailable(id)
	local rec = ns.Codex.Quest(id)
	return not rec or rec.unseen or closedForGood(rec)
end

-- The quest of reward quest q's chain to pick up now: the first not held,
-- not done, its prerequisites done, that the character may take (side,
-- race, class, profession, the level it requires, not the one it is for:
-- Lookup.QuestBlock's minLevel; its giver's reputation; seen on Forever; its
-- parent in the log when it has one) -> record | nil. None when a quest of
-- the chain is closed for good: the wished reward can no longer be had so.
local function nextToTake(q, p, prereqsDone)
	local K = ns.Compat
	local chain = Lookup.QuestChain(q, p, unavailable)
	for _, rec in ipairs(chain) do
		if not K.IsOnQuest(rec.id) then
			local why = Lookup.QuestBlock(rec, p)
			if rec.unseen or closedForGood(rec) or (why and why ~= "level") then return nil end
		end
	end
	for _, rec in ipairs(chain) do
		local id = rec.id
		if id and not K.IsOnQuest(id) and not K.IsQuestCompleted(id) and prereqsDone(rec)
			and not Lookup.QuestBlock(rec, p) and not repShort(rec)
			and not (rec.parent and not K.IsOnQuest(rec.parent)) then
			local active = true
			for _, parent in ipairs(rec.activePre or {}) do
				if not K.IsOnQuest(parent) then active = false break end
			end
			if active then return rec end
		end
	end
	return nil
end

-- Add eligible pick-ups after the log has had its share of the frame's
-- travel estimates. Combine shared prerequisites without claiming all
-- items come from the same reward quest.
function Wish.Rows(ids, from, p, held, prereqsDone, pickupRow)
	local C, K = ns.Codex, ns.Compat
	local takes, order, pickups = {}, {}, {}
	-- The reward quests in id order: when two share the quest to take first, the
	-- items appear in the same order on every plan.
	local byReward, rewards = Wish.Quests(ids), {}
	for q in pairs(byReward) do rewards[#rewards + 1] = q end
	sort(rewards)
	for _, q in ipairs(rewards) do
		local items = byReward[q]
		if held[q] then
			Wish.Mark(held[q], items)
		elseif not K.IsOnQuest(q) and not K.IsQuestCompleted(q) and C.Quest(q) then
			local rec = nextToTake(q, p, prereqsDone)
			if rec then
				local e = takes[rec.id]
				if not e then
					e = { rec = rec, items = {}, seen = {}, reward = q }
					takes[rec.id] = e
					order[#order + 1] = rec.id
				end
				if e.reward ~= q then e.reward = nil end
				for _, it in ipairs(items) do
					if not e.seen[it.id] then
						e.seen[it.id] = true
						e.items[#e.items + 1] = it
					end
				end
			end
		end
	end
	sort(order)
	local rows = {}
	for _, id in ipairs(order) do
		local e = takes[id]
		local r = pickupRow(e.rec, e.items, e.reward, from, p)
		if r then
			rows[#rows + 1] = r
			pickups[id] = { title = r.title, level = r.qlvl, zone = e.rec.zone }
		end
	end
	return rows, pickups
end

-- A held quest that rewards a wished item says so on its step and the page.
function Wish.Mark(r, items)
	local text = format(L["For your wish list: %s"], Wish.Names(items))
	r.step.note = r.step.note and (r.step.note .. " " .. text) or text
	r.tag = r.tag and (r.tag .. " \194\183 " .. L["Wish list"]) or L["Wish list"]
end
