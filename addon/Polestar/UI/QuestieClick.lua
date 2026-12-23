-- Optional click on a quest in Questie's tracker (Options > Integrations,
-- off by default): the click sends the quest to Polestar. A normal guide that
-- still has a step for it (pick-up, objective or turn-in, at or after the
-- step in view) goes to that step, as a click on the step list does
-- (Engine.Goto); otherwise Free mode is turned on (never off) and the quest
-- is pinned first. A quest Polestar cannot place says so in chat.
-- Hook only Questie's own buttons. Capture the target before Questie's
-- handler can reuse the row, then send it after Questie has handled the click.
local ADDON, ns = ...
local L = ns.L
local Integration = {}
ns.QuestieClick = Integration

local KEY = "routePlan.questieClick"
ns.RegisterDefaults("routePlan", { questieClick = "off" })

local pool
local pools = setmetatable({}, { __mode = "k" })
local hooked = setmetatable({}, { __mode = "k" })

local function active()
	if ns.LiteMode and ns.LiteMode() then return false end
	local mode = ns.Get(KEY)
	if mode == "left" or mode == "ctrl" or mode == "alt" then return mode end
end

-- Exactly the chosen modifier: "left" takes none (Questie's shift and ctrl
-- clicks are its own shortcuts), "ctrl" and "alt" take that one alone.
local function modifiersMatch(mode)
	local ctrl, alt = IsControlKeyDown() and true or false, IsAltKeyDown() and true or false
	if IsShiftKeyDown() then return false end
	if mode == "ctrl" then return ctrl and not alt end
	if mode == "alt" then return alt and not ctrl end
	return not ctrl and not alt
end

-- Only a normal guide can take the jump. Leave generated Lookup tabs alone.
-- Check the quest id before asking the engine about a step. A mixed step can
-- still be open even though this particular goal is already done.
local function stepFor(q)
	local E = ns.Engine
	local guide, from = E.GetGuide(), E.GetStepIndex()
	if not (guide and from and ns.Free.IsBackTarget(guide.id)) then return end
	for s = from, #guide.steps do
		for g, goal in ipairs(guide.steps[s].goals) do
			if goal.quest == q and E.Applies(s, g) and not E.GoalDone(s, g) and not E.StepPasses(s) then return s end
		end
	end
end

-- Sends quest q to Polestar -> "step" | "free" | "unplaced" | "unavailable"
function Integration.Go(q)
	local s = stepFor(q)
	if s then
		ns.Engine.Goto(s)
		return "step"
	end
	local F = ns.Free
	-- Free mode plans the quests in the log and no others.
	if not ns.Compat.IsOnQuest(q) then
		ns.Print(L["That quest isn't in your quest log."])
		return "unplaced"
	end
	local ok, why = F.Load()
	if ok then ok, why = F.Start() end
	if not ok then
		F.Say(why)
		return "unavailable"
	end
	F.Pin(q, true)
	return "free"
end

-- Questie resets OnClick with SetScript on every redraw. PreClick and
-- PostClick survive it. Share both handlers across all rows and keep the
-- quest id only for the duration of a click (false means hooked and idle).
local function usable(frame)
	return type(frame) == "table" and not (frame.IsForbidden and frame:IsForbidden())
end

local function clickedQuest(self)
	if not usable(self) then return end
	local line = self
	if self == Questie_QuestLogButton then
		if InCombatLockdown() then return end
		line = select(2, self:GetPoint(1))
		if not usable(line) then return end
	end
	if line.onClickMode ~= "quest" or (line.mode ~= "quest" and line.mode ~= "objective") then return end
	local quest = line.Quest
	local q = type(quest) == "table" and ns.Compat.Readable(quest.Id)
	if type(q) == "number" and q > 0 and q % 1 == 0 then return q end
end

local beforeClick = ns.Hook("hook PreClick QuestieClick", function(self, button, down)
	hooked[self] = false
	if down or button ~= "LeftButton" or not pool then return end
	local mode = active()
	if not mode or not modifiersMatch(mode) then return end
	local ok, q = pcall(clickedQuest, self)
	if ok and q then hooked[self] = q end
end)

local afterClick = ns.Hook("hook PostClick QuestieClick", function(self)
	local q = hooked[self]
	hooked[self] = false
	if q and active() then Integration.Go(q) end
end)

local function attach(frame, existing)
	if not usable(frame) or type(frame.HookScript) ~= "function" then return end
	if existing and frame.onClickMode ~= "quest" then return end
	if frame == Questie_QuestLogButton then
		if InCombatLockdown() then return end
	elseif frame.IsProtected and frame:IsProtected() then
		return
	end
	if frame.HasScript and not (frame:HasScript("PreClick") and frame:HasScript("PostClick")) then return end
	frame:HookScript("PostClick", afterClick)
	frame:HookScript("PreClick", beforeClick)
	hooked[frame] = false
end

-- A changed frame API must not interrupt Questie's redraw or build up
-- partial hooks on each retry. Leave an incompatible frame idle.
local function hook(frame, existing)
	if type(frame) ~= "table" or hooked[frame] ~= nil then return end
	if not pcall(attach, frame, existing) then hooked[frame] = false end
end

-- On Forever, Questie anchors one secure button to the hovered quest row.
-- It opens the log itself or forwards just OnClick, bypassing both row
-- hooks. Observe its scripts outside combat and never change its attributes.
local function hookOverlay()
	if pool then hook(Questie_QuestLogButton) end
end
ns.RegisterEvent("PLAYER_REGEN_ENABLED", hookOverlay)

function Integration.Connect()
	pool = nil
	if not active() or not ns.Free or type(QuestieLoader) ~= "table" or type(hooksecurefunc) ~= "function" then return false end
	local ok, p = pcall(QuestieLoader.ImportModule, QuestieLoader, "TrackerLinePool")
	if not ok or type(p) ~= "table" or type(p.GetNextLine) ~= "function" or type(p.GetLine) ~= "function" then return false end
	if not pools[p] then
		local nextLine = ns.Hook("hook GetNextLine QuestieClick", function()
			if pool ~= p then return end
			hookOverlay()
			local found, line = pcall(p.GetCurrentLine)
			if found and line then hook(line) end
		end)
		if not pcall(hooksecurefunc, p, "GetNextLine", nextLine) then return false end
		pools[p] = true
	end
	pool = p
	hookOverlay()
	-- Cover existing quest rows. Leave the unused part of the 250-row pool
	-- untouched until GetNextLine hands a row out. Bound the scan if the API changes.
	for i = 1, 500 do
		local found, line = pcall(p.GetLine, i)
		if not found or not line then break end
		hook(line, true)
	end
	return true
end

ns.On("SETTING_CHANGED", function(path)
	if path == KEY or path == "routePlan" or path == "" then Integration.Connect() end
end)
ns.RegisterEvent("ADDON_LOADED", function(_, name)
	if name == "Questie" then Integration.Connect() end
end)
ns.OnLogin(Integration.Connect)
