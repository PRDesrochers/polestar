-- The frame registry stays with Settings. Move buttons and profile exports
-- need availability and labels even when the editor has never opened.
local ns = Polestar
local M, L = ns.Movers, ns.L
local min, max, format = math.min, math.max, string.format
local function round(v) return math.floor(v + 0.5) end
local specs, order = {}, {}

function M.Register(spec)
	if type(spec) ~= "table" or type(spec.key) ~= "string" or spec.key == "" then return false, "Movers.Register: key must be a string" end
	if type(spec.get) ~= "function" or type(spec.set) ~= "function" then return false, "Movers.Register: get and set must be functions" end
	if not specs[spec.key] then order[#order + 1] = spec.key end
	specs[spec.key] = spec
	if M.OnFrameRegistered then M.OnFrameRegistered(spec.key) end
	return true
end

function M.Keys()
	local out = {}
	for i = 1, #order do out[i] = order[i] end
	return out
end

-- The name of the frame whose place setting `path` is (a spec's keys: a
-- profile string's Window positions name it so), or nil.
function M.KeyLabel(path)
	for _, key in ipairs(order) do
		for _, k in ipairs(specs[key].keys or {}) do
			if k == path then return specs[key].label end
		end
	end
	return nil
end

local function enabled(spec)
	if not spec.enabled then return true end
	return spec.enabled() and true or false
end

-- The box that stands for key's frame: its own, or the one its spec's via()
-- names while its own is off (an alert in the alerts' line). -> key | nil
local function standIn(key)
	local spec = specs[key]
	if not spec then return nil end
	if enabled(spec) then return key end
	local other = spec.via and spec.via()
	if other and specs[other] and enabled(specs[other]) then return other end
	return nil
end

-- Whether key's frame has a box now (its feature on, or its stand-in's).
function M.Movable(key)
	return standIn(key) ~= nil
end

function M.EditorRegistry()
	return specs, order, enabled, standIn
end

---------------------------------------------------------------------------
-- Polestar's own frames
--
-- Each keeps its saved key and its format, read and written here in the
-- frame's own units (its scale): the guide window ui.pos { left, top or
-- bottom }, the arrow nav.arrowPos { point, relPoint, x, y }, the floating
-- button ui.launcherPos { centre x, y }, the quest buttons the character's
-- qol.buttonPos { point, relPoint, x, y }, the compact frames { "CENTER", x,
-- y } (maps.timerPos, maps.trackerPos, party.panelPos), and the alerts
-- { point, x, y } (rares.toastPoint, toasts.transport.point,
-- toasts.whilehere.point). The defaults are the modules' own (the test
-- ui-movers.rs holds them to where each module puts its frame).
---------------------------------------------------------------------------

local function G(name) return function() return _G[name] end end

local function num(v) return type(v) == "number" end

-- A frame saved as { point, x, y } (the point also UIParent's).
local function pointFormat(spec, posKey, default)
	local frame = spec.frame
	local function s() return M.Ratio(frame(), 1) end
	spec.get = function()
		local p = ns.Get(posKey)
		if type(p) ~= "table" or type(p[1]) ~= "string" then p = default end
		local k = s()
		return p[1], p[1], (tonumber(p[2]) or 0) * k, (tonumber(p[3]) or 0) * k
	end
	spec.anchor = function()
		local p = ns.Get(posKey)
		local point = type(p) == "table" and type(p[1]) == "string" and p[1] or default[1]
		return point, point
	end
	spec.set = function(point, _, x, y)
		local k = s()
		ns.Set(posKey, { point, round(x / k), round(y / k) })
	end
	spec.reset = function() ns.Set(posKey, nil) end
	spec.keys = { posKey }
	return M.Register(spec)
end

-- The guide window: ui.pos holds its top-left corner (bottom-left with Grow
-- upward) from the screen's bottom-left; unset, UI/GuideFrame.lua pins it by
-- its top-right (bottom-right) corner 64 in, 240 down (up).
local guideFrame = G("PolestarGuideFrame")
local function guideScale() return M.Ratio(guideFrame(), ns.Get("ui.scale") or 1) end
M.Register({
	key = "guide", label = L["Guide window"], frame = guideFrame, settings = "ui.scale",
	size = function()
		local k = guideScale()
		return (ns.Get("ui.width") or 340) * k, 200 * k
	end,
	get = function()
		local k, pos, up = guideScale(), ns.Get("ui.pos"), ns.Get("ui.growUp")
		if type(pos) == "table" and num(pos[1]) and num(pos[2]) then
			return up and "BOTTOMLEFT" or "TOPLEFT", "BOTTOMLEFT", pos[1] * k, pos[2] * k
		end
		if up then return "BOTTOMRIGHT", "BOTTOMRIGHT", -64 * k, 240 * k end
		return "TOPRIGHT", "TOPRIGHT", -64 * k, -240 * k
	end,
	anchor = function() return ns.Get("ui.growUp") and "BOTTOMLEFT" or "TOPLEFT", "BOTTOMLEFT" end,
	set = function(_, _, x, y)
		local k = guideScale()
		ns.Set("ui.pos", { round(x / k), round(y / k) })
	end,
	reset = function() ns.Set("ui.pos", nil) end,
	keys = { "ui.pos" },
})

-- The arrow (Nav/Arrow.lua): nav.arrowPos, unset its top 140 under the
-- screen's top centre; it is scaled by nav.arrowScale.
if ns.Nav then
	local arrow = G("PolestarNavArrow")
	local function k() return M.Ratio(arrow(), ns.Get("nav.arrowScale") or 1) end
	M.Register({
		key = "arrow", label = L["Arrow"], frame = arrow, settings = "nav.arrowScale",
		enabled = function() return ns.Get("nav.arrow") ~= false end,
		size = function() return 200 * k(), 130 * k() end,
		get = function()
			local pos, s = ns.Get("nav.arrowPos"), k()
			if type(pos) == "table" and type(pos.point) == "string" then
				return pos.point, pos.relPoint or pos.point, (tonumber(pos.x) or 0) * s, (tonumber(pos.y) or 0) * s
			end
			return "TOP", "TOP", 0, -140 * s
		end,
		set = function(point, relPoint, x, y)
			local s = k()
			ns.Set("nav.arrowPos", { point = point, relPoint = relPoint, x = round(x / s), y = round(y / s) })
		end,
		reset = function()
			if ns.Nav.ResetArrowPosition then ns.Nav.ResetArrowPosition() else ns.Set("nav.arrowPos", nil) end
		end,
		keys = { "nav.arrowPos" },
	})
end

-- The floating button (UI/Launcher.lua): ui.launcherPos, its centre from the
-- screen's bottom-left; unset, 440 in from the right and 256 down.
do
	local launcher = G("PolestarLauncher")
	local function k() return M.Ratio(launcher(), 1) end
	M.Register({
		key = "launcher", label = L["Floating button"], frame = launcher, settings = "ui.launcherSize",
		enabled = function() return ns.Get("ui.launcher") and true or false end,
		size = function() return 32 * k(), 32 * k() end,
		get = function()
			local pos, s = ns.Get("ui.launcherPos"), k()
			if type(pos) == "table" and num(pos[1]) and num(pos[2]) then return "CENTER", "BOTTOMLEFT", pos[1] * s, pos[2] * s end
			return "CENTER", "TOPRIGHT", -440 * s, -256 * s
		end,
		anchor = function() return "CENTER", "BOTTOMLEFT" end,
		set = function(_, _, x, y)
			local s = k()
			ns.Set("ui.launcherPos", { round(x / s), round(y / s) })
		end,
		reset = function() ns.Set("ui.launcherPos", nil) end,
		keys = { "ui.launcherPos" },
	})
end

-- The quest buttons (QoL/Buttons.lua): the holder is the quest item button's
-- slot, the others laid out round it (Buttons.Offsets: a column or a row,
-- each at its own size); the box covers them all, and the target list's rows
-- beside the target button while they show (Buttons.ListRect). Its spot is
-- the character's (qol.buttonPos), in the holder's units (qol.buttonScale).
local B = ns.QoL and ns.QoL.Buttons
if B and B.SavedPos and B.SetPosition and B.Offsets and B.Size then
	local function k() return M.Ratio(B.Holder(), ns.Get("qol.buttonScale") or 1) end
	-- The set's edges from the holder's centre, in button pixels.
	local function edges()
		local x0, x1, y0, y1 = 0, 0, 0, 0
		local n = B.ListRows and B.ListRows() or 0
		local at = B.Offsets(n)
		for kind, o in pairs(at) do
			local h = B.Size(kind) / 2
			x0, x1 = min(x0, o[1] - h), max(x1, o[1] + h)
			y0, y1 = min(y0, o[2] - h), max(y1, o[2] + h)
		end
		local r0, r1, r2, r3
		if B.ListRect then r0, r1, r2, r3 = B.ListRect(n) end
		if r0 then
			local t = at.target
			x0, x1 = min(x0, t[1] + r0), max(x1, t[1] + r1)
			y0, y1 = min(y0, t[2] + r2), max(y1, t[2] + r3)
		end
		return x0, x1, y0, y1
	end
	-- The holder's centre in UIParent's units.
	local function holderCentre()
		local p, s = B.SavedPos(), k()
		local hs = B.Size("item") * s
		local l, b = M.RectOf(p[1], p[2], (tonumber(p[3]) or 0) * s, (tonumber(p[4]) or 0) * s, hs, hs)
		return l + hs / 2, b + hs / 2
	end
	M.Register({
		key = "buttons", label = L["Quest buttons"], frame = B.Holder, fixedSize = true, settings = "qol.buttonScale",
		size = function()
			local x0, x1, y0, y1 = edges()
			local s = k()
			return (x1 - x0) * s, (y1 - y0) * s
		end,
		get = function()
			local cx, cy = holderCentre()
			local x0, _, y0 = edges()
			local s = k()
			return "BOTTOMLEFT", "BOTTOMLEFT", cx + x0 * s, cy + y0 * s
		end,
		anchor = function() return "BOTTOMLEFT", "BOTTOMLEFT" end,
		set = function(_, _, x, y)
			local p, s = B.SavedPos(), k()
			local x0, _, y0 = edges()
			local hs = B.Size("item") * s
			local cx, cy = x - x0 * s, y - y0 * s
			local ox, oy = M.OffsetOf(p[1], p[2], cx - hs / 2, cy - hs / 2, hs, hs)
			B.SetPosition({ p[1], p[2], round(ox / s), round(oy / s) })
		end,
		reset = function() B.SetPosition(nil) end,
		-- The character's own spot (QoL/Buttons.lua), nil at the default.
		save = function() return ns.QoL.State().buttonPos end,
		restore = function(p) B.SetPosition(p) end,
	})
end

-- The compact frames (Maps.CompactFrame): saved as { "CENTER", x, y } once
-- dragged; their modules re-place them on the setting's change.
if ns.Maps then
	pointFormat({ key = "flightTimer", label = L["Flight timer"], frame = G("PolestarFlightTimer"), settings = "trackers.flight.scale",
		enabled = function() return ns.Get("maps.flightTimer") ~= false end,
		size = function() return 220, 34 end }, "maps.timerPos", { "TOP", 0, -140 })
	pointFormat({ key = "instances", label = L["Instance tracker"], frame = G("PolestarInstanceTracker"), settings = "trackers.instances.scale",
		enabled = function() return ns.Get("maps.instances") ~= false end,
		size = function() return 230, 30 end }, "maps.trackerPos", { "TOPRIGHT", -220, -220 })
	-- The dungeon tracker (UI/DungeonTracker.lua), a compact frame too.
	pointFormat({ key = "dungeonTracker", label = L["Dungeon tracker"], frame = G("PolestarDungeonTracker"), settings = "trackers.dungeon.scale",
		enabled = function() return ns.Get("trackers.dungeon.enabled") ~= false end,
		size = function() return 300, 260 end }, "trackers.dungeon.pos", { "TOPRIGHT", -220, -290 })
end
if ns.Party then
	pointFormat({ key = "party", label = L["Party panel"], frame = G("PolestarPartyPanel"), settings = "trackers.party.scale",
		enabled = function() return ns.Get("party.panel") ~= false end,
		size = function() return 260, 96 end }, "party.panelPos", { "TOPLEFT", 280, -220 })
end

-- The alerts: the rare alert (Rares/Toast.lua, rares.toastPoint), the
-- transport alert and Polestar's notices (Nav/Alerts.lua,
-- toasts.transport.point) and the While you're here card (UI/WhileHere.lua,
-- toasts.whilehere.point), and the heads-up card when it has a spot of its
-- own (UI/ClassToast.lua, toasts.headsup.pos); each module re-places its card
-- on the change.
-- While the alerts line up (toasts.stack) they hang from one line, which
-- UI/Looks/Toasts.lua registers as its own mover, so these step aside (and
-- the line's box stands in for them: via).
-- Registered once every file has loaded: Rares loads after UI.
local function own(fn) return function() return ns.Get("toasts.stack") ~= true and fn() end end
local function line() return ns.Get("toasts.stack") == true and "toastLine" or nil end
ns.OnInit(function()
	if ns.Rares and ns.Rares.Toast then
		pointFormat({ key = "rareAlert", label = L["Rare alert"], frame = G("PolestarRareToast"), via = line, settings = "toasts.rare.scale",
			enabled = own(function() return ns.Get("rares.alerts") ~= false end),
			size = function() return 368, 104 end }, "rares.toastPoint", { "TOP", 0, -132 })
	end
	if ns.Nav and ns.Nav.alerts then
		pointFormat({ key = "transportAlert", label = L["Transport alert"], frame = G("PolestarAlert"), via = line, settings = "toasts.transport.scale",
			enabled = own(function() return ns.Get("nav.alerts") ~= false and ns.Get("nav.alertBanner") ~= false end),
			size = function() return 320, 56 end }, "toasts.transport.point", { "TOP", 0, -72 })
	end
	pointFormat({ key = "whileHere", label = L["While you're here"], frame = G("PolestarWhileHereToast"), via = line, settings = "toasts.whilehere.seconds",
		enabled = own(function() return ns.Get("behavior.whileHere") ~= false and ns.Get("behavior.whileHereToast") ~= false end),
		size = function()
			local T = ns.UI and ns.UI.WhileHereToast
			if T and T.Size then return T.Size() end
			return 320, 46
		end }, "toasts.whilehere.point", { "TOP", 0, -150 })
	-- The heads-up card (UI/ClassToast.lua: a class quest, a dungeon) on a spot
	-- of its own: only while its place is "free" (else it sits on the guide
	-- window and follows it).
	local CT = ns.UI and ns.UI.ClassToast
	if CT and CT.PlaceSetting then
		pointFormat({ key = "headsUp", label = L["Heads-up card"], frame = G("PolestarClassToast"), settings = "toasts.headsup.place",
			enabled = function() return CT.PlaceSetting() == "free" end,
			size = function() return 340, CT.Compact() and 40 or 120 end }, "toasts.headsup.pos", CT.FREE_AT)
	end
end)

---------------------------------------------------------------------------
-- Settings: Look > Guide window > Window > Position, with the window's own lock
---------------------------------------------------------------------------

do
	local ok, err = ns.RegisterOptions({
		page = L["Guide window"], tab = L["Window"], section = L["Position"],
		controls = {
			{ kind = "button", icon = "resize", button = L["Unlock"], label = L["Move frames"], new = "0.3.8",
				help = L["A box over each of Polestar's frames (the guide window, the arrow, the buttons, the alerts and the trackers) to drag where you want it, with a grid and snapping. Also /polestar unlock."],
				search = "move, unlock, drag, position, place, layout, edit mode, mover, movers, arrange, reposition, anchor, grid, snap, align, nudge",
				onClick = function() M.Unlock() end },
			{ kind = "toggle", key = "movers.snap", label = L["Snap while moving"], new = "0.3.8",
				help = L["A dragged frame lines up with the screen's centre and with the other frames' edges and centres."],
				search = "snap, align, line up, magnet, guides, edges, centre, center" },
			{ kind = "toggle", key = "movers.grid", label = L["Grid"], new = "0.3.8",
				help = L["Lines to line frames up on while they are unlocked; a dragged frame lands on them."],
				search = "grid, lines, align, snap, layout" },
			{ kind = "dropdown", key = "movers.gridSize", label = L["Grid size"], new = "0.3.8", child = true,
				disabled = function() return not ns.Get("movers.grid") end,
				help = L["How far apart the grid's lines are."], search = "grid size, spacing, finer, coarser, pixels",
				choices = { { value = 8, label = format(L["%d px"], 8) }, { value = 16, label = format(L["%d px"], 16) }, { value = 32, label = format(L["%d px"], 32) } } },
			{ kind = "button", icon = "reset", button = L["Reset"], label = L["Reset all positions"], new = "0.3.8", confirm = true,
				help = L["Every Polestar frame goes back to its default place."],
				search = "reset positions, default place, move back, restore layout",
				onClick = function() M.ResetAll() end },
		},
	})
	if not ok and geterrorhandler then geterrorhandler()(err) end
end

-- The frames other modules gave core's door before this loaded (the alert
-- line, UI/Toasts.lua), after Polestar's own, as they came.
local pending = M.pending
M.pending = nil
for _, spec in ipairs(pending or {}) do M.Register(spec) end
