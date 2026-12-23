-- Restock (qol.restock, on by default): drinks, food, ammunition and any
-- other item (reagents, say) topped up to amounts the player sets for this
-- character, at any merchant that sells them, on a press of the Restock
-- button under the merchant window. Nothing is bought without that press.
--
-- The amounts: Drinks, Food and Ammunition on the options page (Quality of
-- Life > Vendors > Restock), and any item with `/polestar restock <item>
-- <amount>` (0 forgets it). Drinks, food and ammunition go by kind, so they
-- keep up with your level: everything of that kind in the bags counts
-- towards the amount, and the merchant's best one you can use now is bought
-- (the highest level, then the dearest).
--   drink: a consumable whose use is the spell named like spell 430 (the
--     client's "Drink"; Refreshing Spring Water's, item 159);
--   food: likewise spell 433 ("Food"; Tough Hunk of Bread's, item 4540)
--     (cmangos classicdb item_template spellid_1);
--   ammunition: arrows for a bow or crossbow worn, shot for a gun
--     (Projectile class 6, subclass 2 and 3 there); nothing without one.
-- What is still on its way from an earlier purchase counts (QoL/Buy.lua), a
-- press spends at most Buy.MAX_SPEND, money short is said, and goods for
-- other currencies or items are left alone.
--
-- Client: GetMerchantNumItems, GetMerchantItemID, C_MerchantFrame.GetItemInfo
-- (isUsable), C_Item.GetItemSpell, C_Spell.GetSpellName, GetInventoryItemID;
-- MERCHANT_SHOW, MERCHANT_UPDATE, MERCHANT_CLOSED.

local ADDON, ns = ...
local L = ns.L
local QoL = ns.QoL
local Client = QoL.Client

local type, pairs, ipairs, tonumber, format = type, pairs, ipairs, tonumber, string.format
local floor, max = math.floor, math.max

local Restock = {}
QoL.Restock = Restock

local DRINK_SPELL, FOOD_SPELL = 430, 433
local ARROW, BULLET = 2, 3
-- The ranged weapons that shoot (ItemWeaponSubclass): bows and crossbows
-- take arrows, guns take shot.
local SHOOTS = { [2] = ARROW, [18] = ARROW, [3] = BULLET }
local KINDS = { "drink", "food", "ammo" }
-- The options page's slider ends: five stacks of drinks or food, ten of arrows.
Restock.LIMITS = { drink = 100, food = 100, ammo = 2000 }

local open = false
local button
local bagsBuf = { drink = 0, food = 0, ammo = 0 }
local LABEL = { drink = L["Drinks"], food = L["Food"], ammo = L["Ammunition"] }

-- Per-character amounts: { drink, food, ammo, items = { [itemID] = n } }.
local function amounts()
	local s = QoL.State()
	local r = s.restock
	if type(r) ~= "table" then
		r = {}
		s.restock = r
	end
	if type(r.items) ~= "table" then r.items = {} end
	return r
end

function Restock.Get(kind)
	return tonumber(amounts()[kind]) or 0
end

-- kind: "drink", "food" or "ammo"; nil or 0 clears it.
function Restock.Set(kind, n)
	n = tonumber(n)
	amounts()[kind] = n and n > 0 and floor(n) or nil
	ns.Fire("RESTOCK_CHANGED")
end

function Restock.GetItem(id) return tonumber(amounts().items[id]) or 0 end

function Restock.SetItem(id, n)
	n = tonumber(n)
	amounts().items[id] = n and n > 0 and floor(n) or nil
	ns.Fire("RESTOCK_CHANGED")
end

function Restock.Items() return amounts().items end

-- The ammunition subclass the worn ranged weapon shoots, or nil.
local function ammoType()
	local id = Client.WornID(Client.RANGED_SLOT)
	if not id then return nil end
	local classID, subclassID = Client.ItemKind(id)
	if classID ~= 2 then return nil end -- Enum.ItemClass.Weapon
	return SHOOTS[subclassID]
end

-- Which kind an item is ("drink", "food", "ammo") or nil. ammo: the kind
-- the worn weapon shoots only.
function Restock.KindOf(id, shoots)
	local classID, subclassID = Client.ItemKind(id)
	if classID == Client.CLASS_PROJECTILE then
		return shoots ~= nil and subclassID == shoots and "ammo" or nil
	end
	if classID ~= 0 then return nil end -- Enum.ItemClass.Consumable
	local spell = Client.ItemSpell(id)
	if not spell then return nil end
	if spell == Client.SpellName(DRINK_SPELL) then return "drink" end
	if spell == Client.SpellName(FOOD_SPELL) then return "food" end
	return nil
end

-- kind -> count in the bags (reuses a single buffer to avoid per-bag-update allocations).
local function have(shoots, targets)
	-- Avoid a full item-info table for every unrelated slot on each shot.
	local itemID = C_Container and C_Container.GetContainerItemID
	bagsBuf.drink, bagsBuf.food, bagsBuf.ammo = 0, 0, 0
	for bag = 0, Client.NumBags() do
		for slot = 1, Client.NumSlots(bag) do
			local id, info
			if itemID then
				id = itemID(bag, slot)
			else
				info = Client.SlotInfo(bag, slot)
				id = info and info.itemID
			end
			local kind = id and Restock.KindOf(id, shoots)
			if kind and (tonumber(targets[kind]) or 0) > 0 then
				info = info or Client.SlotInfo(bag, slot)
				if info then bagsBuf[kind] = bagsBuf[kind] + (info.stackCount or 1) end
			end
		end
	end
	return bagsBuf
end

local function usable(i)
	local M = C_MerchantFrame
	if M and M.GetItemInfo then
		local info = M.GetItemInfo(i)
		return not info or info.isUsable ~= false
	end
	return true
end

-- What a press buys here: a list of { i, id, name, need, items, cost,
-- price, perStack } in merchant order, then the ones left: { name, need,
-- cost, why = "money" | "cap" }. Empty lists when nothing is short.
function Restock.Plan()
	local buy, left = {}, {}
	if not QoL.On("restock") then return buy, left end
	local shoots = ammoType()
	local targets = {}
	for _, kind in ipairs(KINDS) do targets[kind] = Restock.Get(kind) end
	local items = amounts().items
	local best = {} -- kind -> { i, id, level, price }
	local level = UnitLevel and UnitLevel("player")
	local readable = ns.Compat and ns.Compat.Readable
	if readable then level = readable(level) end
	if type(level) ~= "number" or level <= 0 then level = 1 end
	local wantItem = {}
	for i = 1, (GetMerchantNumItems and GetMerchantNumItems() or 0) do
		local id = GetMerchantItemID(i)
		if id then
			local _, price, _, _, extendedCost = QoL.Buy.ItemInfo(i)
			if not extendedCost and (price or 0) > 0 and usable(i) then
				if (tonumber(items[id]) or 0) > 0 and not wantItem[id] then wantItem[id] = i end
				local kind = Restock.KindOf(id, shoots)
				if kind and targets[kind] > 0 then
					local lvl = Client.ItemMinLevel(id) or 0
					local b = best[kind]
					if lvl <= level and (not b or lvl > b.level or (lvl == b.level and price > b.price)) then
						best[kind] = { i = i, id = id, level = lvl, price = price }
					end
				end
			end
		end
	end
	local need = {} -- merchant index -> items needed
	local bags = have(shoots, targets)
	local Buy = QoL.Buy
	for _, kind in ipairs(KINDS) do
		local b = best[kind]
		if b then
			local n = targets[kind] - bags[kind] - Buy.OnTheWay(b.id)
			if n > 0 then need[b.i] = (need[b.i] or 0) + n end
		end
	end
	for id, i in pairs(wantItem) do
		local n = (tonumber(items[id]) or 0) - Client.ItemCount(id) - Buy.OnTheWay(id)
		-- An item set by hand that is also the best of its kind: the larger need.
		if n > 0 then need[i] = max(need[i] or 0, n) end
	end
	local money, spent = Client.Money(), 0
	for i = 1, (GetMerchantNumItems and GetMerchantNumItems() or 0) do
		local n = need[i]
		if n then
			local id = GetMerchantItemID(i)
			local name, price, perStack, numAvailable = Buy.ItemInfo(i)
			name = name or (L["Item"] .. " " .. id)
			perStack = (perStack and perStack > 0) and perStack or 1
			local got, cost, shortItems, shortCost = Buy.Plan(n, price, perStack, numAvailable, money)
			if spent + cost > Buy.MAX_SPEND then
				left[#left + 1] = { name = name, need = n, cost = cost + shortCost, why = "cap" }
			else
				if got > 0 then
					buy[#buy + 1] = { i = i, id = id, name = name, need = n, items = got, cost = cost, price = price, perStack = perStack }
					money, spent = money - cost, spent + cost
				end
				if shortItems > 0 then left[#left + 1] = { name = name, need = shortItems, cost = shortCost, why = "money" } end
			end
		end
	end
	return buy, left
end

local function total(list)
	local t = 0
	for _, e in ipairs(list) do t = t + e.cost end
	return t
end

-- The press: buy the plan, and say what is left.
function Restock.Run()
	if not open then return end
	local buy, left = Restock.Plan()
	for _, e in ipairs(buy) do QoL.Buy.Purchase(e.i, e.id, e.name, e.items, e.price, e.perStack) end
	for _, e in ipairs(left) do
		if e.why == "money" then
			ns.Print(format(L["Not enough money to buy %d %s (%s)."], e.need, e.name, QoL.Money(e.cost)))
		else
			ns.Print(format(L["Left %d %s (%s) for you to buy."], e.need, e.name, QoL.Money(e.cost)))
		end
	end
	Restock.Update()
end

---------------------------------------------------------------------------
-- The button under the merchant window
---------------------------------------------------------------------------

local function makeButton()
	local W = ns.Widgets
	local parent = MerchantFrame or UIParent
	if W and W.Button then
		button = W.Button(parent, L["Restock"], function() Restock.Run() end, { primary = true })
	else
		button = CreateFrame("Button", nil, parent)
		button:SetSize(120, 26)
		button:SetScript("OnClick", ns.Hook("click Restock button", function() Restock.Run() end))
	end
	button:SetFrameStrata("HIGH")
	button:ClearAllPoints()
	button:SetPoint("TOPRIGHT", parent, "BOTTOMRIGHT", 0, -4)
	button:Hide()
end

-- Shown while the merchant sells something short of its amount, not while
-- Polestar is hidden.
function Restock.Update()
	if not open or ns.Hidden() then
		if button then button:Hide() end
		return
	end
	local buy = Restock.Plan()
	if #buy == 0 then
		if button then button:Hide() end
		return
	end
	if not button then makeButton() end
	local text = format(L["Restock (%s)"], QoL.Money(total(buy)))
	local W = ns.Widgets
	if W and W.SetButtonText and button.Label then W.SetButtonText(button, text) end
	local lines = {}
	for _, e in ipairs(buy) do lines[#lines + 1] = format("%d %s", e.items, e.name) end
	button.psTip, button.psTipLines = L["Restock"], lines
	button:Show()
end
local updateSoon = QoL.Coalesce(Restock.Update)

---------------------------------------------------------------------------
-- Low-supply alerts in the field (qol.restockLow)
---------------------------------------------------------------------------

-- Only a supply seen above a quarter can warn. A change of ammunition
-- type starts a fresh count, even when both weapons use the same target.
local armed = {}
local tracking = false

local function checkOne(key, count, target, shoots)
	local supply = shoots or true
	local previous = armed[key]
	armed[key] = count > floor(target / 4) and supply or nil
	if previous == supply and not armed[key] then
		local label = LABEL[key]
		if shoots then
			label = shoots == BULLET and L["Bullets"] or L["Arrows"]
		elseif not label then
			label = Client.ItemLink(key) or (L["Item"] .. " " .. key)
		end
		ns.Notice(format(L["%s low: %d of %d. Restock at a merchant."], label, count, target))
	end
end

local function checkLow()
	-- A merchant may have opened since the bag event was queued.
	if open or not tracking then return end
	local r = amounts()
	local d, f, a = tonumber(r.drink) or 0, tonumber(r.food) or 0, tonumber(r.ammo) or 0
	local shoots = a > 0 and ammoType() or nil
	if not shoots then armed.ammo = nil end
	if d > 0 or f > 0 or shoots then
		local bags = have(shoots, r)
		if d > 0 then checkOne("drink", bags.drink, d) end
		if f > 0 then checkOne("food", bags.food, f) end
		if shoots then checkOne("ammo", bags.ammo, a, shoots) end
	end
	for id, target in pairs(r.items) do
		local n = tonumber(target) or 0
		if n > 0 then checkOne(id, Client.ItemCount(id), n) end
	end
end
local checkLowSoon = QoL.Coalesce(checkLow)

-- Take a silent baseline on login, after trading and when settings change.
-- With no targets, bag events need neither a timer nor a bag scan.
local function resetLow()
	for key in pairs(armed) do armed[key] = nil end
	local r = QoL.State().restock
	tracking = type(r) == "table" and not ns.Hidden() and ns.Get("ui.chatMessages") ~= false
		and QoL.On("restock") and QoL.On("restockLow")
		and ((tonumber(r.drink) or 0) > 0 or (tonumber(r.food) or 0) > 0 or (tonumber(r.ammo) or 0) > 0
			or (type(r.items) == "table" and next(r.items) ~= nil))
	checkLow()
end

ns.RegisterEvent("PLAYER_ENTERING_WORLD", resetLow)
ns.RegisterEvent("MERCHANT_SHOW", function()
	open = true
	updateSoon()
end)
ns.RegisterEvent("MERCHANT_UPDATE", function() if open then updateSoon() end end)
ns.RegisterEvent("BAG_UPDATE_DELAYED", function()
	if open then updateSoon() elseif tracking then checkLowSoon() end
end)
ns.RegisterEvent("MERCHANT_CLOSED", function()
	open = false
	if button then button:Hide() end
	resetLow()
end)
local function refresh()
	if open then updateSoon() end
	resetLow()
end
ns.On("RESTOCK_CHANGED", refresh)
ns.On("SETTING_CHANGED", function(path)
	if path == "" or path == "qol" or path == "qol.restock" then
		refresh()
	elseif path == "qol.restockLow" or path == "ui" or path == "ui.chatMessages" then
		resetLow()
	end
end)
ns.On("POLESTAR_HIDDEN", refresh)

---------------------------------------------------------------------------
-- /polestar restock [drink|food|ammo|<item>] [amount]
---------------------------------------------------------------------------

local WORDS = { drink = "drink", drinks = "drink", water = "drink", food = "food", ammo = "ammo", ammunition = "ammo", arrows = "ammo", shot = "ammo" }
Restock.Label = LABEL

function Restock.Command(rest)
	rest = rest or ""
	local n = tonumber(rest:match("(%d+)%s*$"))
	local what = n and rest:gsub("%s*%d+%s*$", "") or rest
	what = what:match("^%s*(.-)%s*$")
	if what == "" then
		local any = false
		for _, kind in ipairs(KINDS) do
			local v = Restock.Get(kind)
			if v > 0 then
				ns.Print(format(L["Restock: %s to %d"], LABEL[kind], v))
				any = true
			end
		end
		for id, v in pairs(amounts().items) do
			local link = ns.Compat.ItemLink and ns.Compat.ItemLink(id) or (L["Item"] .. " " .. id)
			ns.Print(format(L["Restock: %s to %d"], link, v))
			any = true
		end
		if not any then ns.Print(L["Nothing to restock. Set amounts on the settings page, or: /polestar restock <item> <amount>."]) end
		return
	end
	local kind = WORDS[what:lower()]
	local id = not kind and (Client.ItemIDFromLink(what) or tonumber(what))
	if not (kind or id) or not n then
		ns.Print(L["Usage: /polestar restock [drink|food|ammo|<item>] <amount>"])
		return
	end
	if kind then
		Restock.Set(kind, n)
		ns.Print(format(L["Restock: %s to %d"], LABEL[kind], Restock.Get(kind)))
	else
		Restock.SetItem(id, n)
		local name = what:find("|H", 1, true) and what or (L["Item"] .. " " .. id)
		if n > 0 then ns.Print(format(L["Restock: %s to %d"], name, n)) else ns.Print(format(L["Restock: %s forgotten"], name)) end
	end
end

if ns.RegisterCommand then
	ns.RegisterCommand("restock", Restock.Command, L["Amounts to restock at merchants: drink, food, ammo or an item"], true)
end
