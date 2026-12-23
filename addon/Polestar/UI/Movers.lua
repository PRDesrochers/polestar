-- Unlock mode's door in core: /polestar unlock and /polestar lock, the
-- mode's saved settings and ns.Movers. The mode itself (a box over every
-- movable frame, the grid, snapping, the bar; Polestar_Movers/Editor.lua)
-- loads after the frame registry in Polestar_Options, on first use.
--
--   ns.Movers.Register(spec)    a frame's mover (the editor file says what a
--                               spec holds), kept here until Settings loads
--   ns.Movers.IsUnlocked(), IsSuspended(), Lock(), Save(), Exit(), Revert(),
--   Changed()                   false, 0 and nothing until it has loaded
--   ns.Movers.Keys()            loads only the registry in Settings
--   ns.Movers.Unlock([key]), Toggle(), Rect(key), MoveTo(key, left, bottom),
--   Reset(key), ResetAll(), Box(key), ... load the mode, then run as
--   it has them (in a fight Unlock, Toggle and resets say no, as the mode does)

local ADDON, ns = ...
local L = ns.L

ns.RegisterDefaults("movers", { grid = true, gridSize = 32, snap = true })

local M = { pending = {} }
ns.Movers = M

function M.Register(spec)
	M.pending[#M.pending + 1] = spec
	return true
end

function M.IsUnlocked() return false end
function M.IsSuspended() return false end
function M.Lock() end
M.Save, M.Exit = M.Lock, M.Lock
function M.Revert() return 0 end
function M.Changed() return 0 end

local function combat() return InCombatLockdown and InCombatLockdown() and true or false end

-- The mode's functions, each loading it first; it puts its own in their place.
local LOADS = { "Unlock", "Toggle", "Rect", "MoveTo", "Reset", "ResetAll", "Keys", "Box", "Selected", "Snap",
	"RectOf", "OffsetOf", "Ratio", "DragTo", "EndDrag", "Nudge", "GridLines", "Refresh" }
for _, name in ipairs(LOADS) do
	local stub
	stub = function(...)
		if combat() and (name == "Unlock" or name == "Toggle" or name == "Reset" or name == "ResetAll") then
			ns.Print(L["You can't move frames in combat."])
			return false
		end
		local UI = ns.UI
		if not (UI and UI.LoadOptions and UI.LoadOptions()) then return nil end
		-- Settings supplies the registry (including Keys) without the editor.
		if M[name] == stub then
			local loaded = ns.Data.Pack("Polestar_Movers")
			if not loaded or M[name] == stub then
				ns.Print(L["Move frames could not load. Check that Polestar_Movers is installed and enabled."])
				return false
			end
		end
		return M[name](...)
	end
	M[name] = stub
end

ns.RegisterCommand("unlock", function() M.Toggle() end, L["Move Polestar's frames (again to lock them)"])
ns.RegisterCommand("lock", function() M.Lock() end, L["Lock Polestar's frames in place"])
