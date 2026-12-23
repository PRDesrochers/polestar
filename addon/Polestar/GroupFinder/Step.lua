-- Polestar Group Finder: the guide's live step.
--
-- Group Finder matches and replies for the open quests of
-- the live step (Quests.Relevant, Quests.OnStep, Matcher), and opens the panel
-- near their objective (Nearby.lua). Read from the Engine (Engine.GetGuide /
-- GetLiveStep, the step's goals' `quest`) and the Compat layer, kept until the
-- step, the guide or the tabs change, or the quest log does.

local ns = select(2, ...).GroupFinder.Private
local P = ns.P

local stepCache, stepDirty = {}, true

-- Free mode and guides describe a dropper differently. Only a hostile
-- creature can supply a rank. Object and creature ids can overlap.
local PARTY = { elite = true, group = true, dungeon = true, raid = true }
local GROUP_RANK = { [1] = true, [2] = true, [3] = true }
local CODEX_GROUP = { ["group-elite"] = true, dungeon = true, raid = true }

-- Shared by the row button and the suggestion the arrow leads to. Free
-- mode already has the Codex. Never load a pack just to paint a guide row.
function ns.QuestWantsGroup(id, goal, view)
	if ns.Quests.Kind(id) == "g" then return true end
	local npc
	if type(goal) == "table" then
		local party, src = goal.group or goal.party, (view and view.source) or goal.source
		if type(party) == "table" and PARTY[party.kind] and not (party.kind == "elite" and party.near) then return true end
		if (goal.fromKind or "npc") == "npc" and (not src or src.enemy) then
			if GROUP_RANK[goal.fromRank] or (src and GROUP_RANK[src.rank]) then return true end
			npc = tonumber(goal.fromId) or (src and tonumber(src.id))
		end
		if goal.t == "kill" then npc = tonumber(goal.npc) or npc end
	end
	local C = P.Codex
	if not (C and C.IsLoaded()) then return false end
	local mob = npc and C.Npc(npc)
	if mob and (mob.elite or mob.boss) then return true end
	local quest = C.Quest(id)
	return (quest and CODEX_GROUP[quest.kind]) or false, quest and quest.kind
end

-- Return the aimed row even when it does not qualify. Its distance is
-- then unrelated to the live step. The explicit row button works either way.
function ns.PickedSuggestionQuest()
	if not (ns.Get("enabled") and ns.Get("openNear")) then return end
	local E = P.Engine
	if not (E and E.AimedWhileHere) then return end
	local view, goal = E.AimedWhileHere()
	if not view then return end
	if not ns.Get("pickedSuggestion") then return nil, view, "setting off" end
	local nav = P.Nav
	if nav and ((nav.IsOverride and nav.IsOverride()) or (nav.IsHeld and nav.IsHeld())) then return nil, view, "manual target" end
	local id = tonumber(view.quest)
	if not id then return nil, view, "no quest" end
	if not ns.Quests.Has(id) or not ns.Quests.Pending(id) then return nil, view, "quest not open" end
	local wanted, kind = ns.QuestWantsGroup(id, goal, view)
	if wanted then return id, view end
	if ns.Get("debug") then
		return nil, view, string.format("quest %d wants no group (codex kind %s)", id, kind or "solo")
	end
	return nil, view
end

local PRE_ACCEPT_VERBS = { accept = true, complete = true, kill = true, collect = true }

local function isEscort(goal, id, E)
	if goal.escort == true then return true end
	if E.EscortQuest and E.EscortQuest(id) then return true end
	return P.EscortQuests and P.EscortQuests.IsEscort and P.EscortQuests.IsEscort(id) or false
end

local function isCompleted(id, C)
	if C and C.IsQuestCompleted and C.IsQuestCompleted(id) then return true end
	if C_QuestLog and C_QuestLog.IsQuestFlaggedCompleted then
		local ok, r = pcall(C_QuestLog.IsQuestFlaggedCompleted, id)
		if ok and r then return true end
	elseif IsQuestFlaggedCompleted then
		local ok, r = pcall(IsQuestFlaggedCompleted, id)
		if ok and r then return true end
	end
	return false
end

-- The open quests of the live step (ids, in the step's order): quests in the
-- log and not ready to hand in (skipping accept/turnin goals), plus open
-- pre-accept escort quests (players must group before accepting, as accepting
-- immediately starts the escort NPC).
function ns.PolestarStepQuests()
	if not stepDirty then return stepCache end
	stepDirty = false
	local out = {}
	local E, C = P.Engine, P.Compat
	local g = E.GetGuide()
	local i = g and E.GetLiveStep()
	local step = i and type(g.steps) == "table" and g.steps[i]
	if type(step) == "table" and type(step.goals) == "table" then
		local seen, view, viewLoaded = {}, nil, false
		for gi, goal in ipairs(step.goals) do
			local t = type(goal) == "table" and goal.t
			local id = type(goal) == "table" and tonumber(goal.quest)
			if id and not seen[id] and t ~= "turnin" then
				local onQuest = C.IsOnQuest(id)
				if onQuest and t ~= "accept" and not C.IsQuestReadyForTurnIn(id) then
					seen[id] = true
					out[#out + 1] = id
				elseif not onQuest and PRE_ACCEPT_VERBS[t] and isEscort(goal, id, E)
					and not isCompleted(id, C) and not C.IsQuestReadyForTurnIn(id)
					and not (E.EscortSkipped and E.EscortSkipped(g, id))
					and not (E.IsQuestSkipped and E.IsQuestSkipped(id)) then
					if not viewLoaded then
						viewLoaded = true
						if E.GetStepView then
							local ok, v = pcall(E.GetStepView, i, true, true)
							view = ok and v or nil
						end
					end
					local vg = view and view.goals and view.goals[gi]
					local st = (vg and vg.status) or goal.status
					if st ~= "done" and st ~= "skipped" and st ~= "na" then
						seen[id] = true
						out[#out + 1] = id
					end
				end
			end
		end
	end
	stepCache = out
	return stepCache
end

local function dirty()
	stepDirty = true
	ns.Fire("POLESTAR_STEP")
end
for _, msg in ipairs({ "STEP_CHANGED", "STEP_UPDATED", "GUIDE_CHANGED", "TABS_CHANGED", "PLAYER_SKIPPED_QUEST", "PLAYER_UNSKIPPED_QUEST" }) do P.On(msg, dirty) end
for _, ev in ipairs({ "QUEST_LOG_UPDATE", "QUEST_ACCEPTED", "QUEST_REMOVED", "QUEST_TURNED_IN" }) do
	ns.RegisterEvent(ev, function() stepDirty = true end)
end
ns.On("POLESTAR_STEP", function() if ns.UI then ns.UI.Refresh() end end)
