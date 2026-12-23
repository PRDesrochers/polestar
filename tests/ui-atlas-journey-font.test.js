'use strict';
// Atlas Journey footer times must follow the skin without passing a font
// file path to SetFontObject (#6909).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const LEGS = `
local LEGS = {
	{ kind = "walk", label = "Walk to pier", seconds = 30, rest = 60, yards = 200,
		from = { c = 0, wx = 0, wy = 0 }, to = { c = 0, wx = 200, wy = 0 } },
	{ kind = "boat", label = "Take the boat", rideLabel = "Riding", seconds = 60, wait = 30, ride = 30, rest = 0, yards = 1000,
		transport = { id = "b1" }, side = "a", from = { c = 0, wx = 200, wy = 0 }, to = { c = 1, wx = -200, wy = 0 } },
}
Polestar.Nav.GetRoute = function() return LEGS, 1 end
Polestar.Nav.travel = { Active = function() return true end, Progress = function() return 25, 180 end }
`;

test('Atlas Journey footer times follow the guide font and fit beside the total (#6909)', () => {
	const [before, after, narrow, wide] = runAddon({
		stubs: ['stub_world.lua', 'stub_ui.lua'],
		saved: {
			Polestar: 'PolestarDB = { settings = { ui = { skin = "atlas", layout = "atlas", shown = true }, nav = { journeySteps = true, journeyOpen = false }, guideWindow = { journeyStyle = "foot" } } }',
		},
		addons: ['Polestar', 'Polestar_Skins'],
		script: `
			local badFontObject = {}
			local Methods = stub.Methods
			assert(type(Methods) == "table" and type(Methods.SetFontObject) == "function", "expected stub.Methods.SetFontObject")
			local origSetFontObject = Methods.SetFontObject
			Methods.SetFontObject = function(self, obj)
				if type(obj) == "string" and (obj:find("[/\\\\]") or obj:lower():find("%.ttf") or _G[obj] == nil) then
					badFontObject[#badFontObject + 1] = obj
					error("FontString:SetFontObject(): Couldn't find font named " .. obj, 2)
				end
				return origSetFontObject(self, obj)
			end
			uistub.install()
			stub.login()
			if not Polestar.Theme.LayoutId() then Polestar.Theme.SetLayout("atlas") end
			uistub.setGuide("forever/alliance/human/01-elwynn-forest", 2)
			${LEGS}
			Polestar.Fire("ROUTE_CHANGED", LEGS)
			Polestar.UI.GuideFrame.Render()
			stub.advance(0.2)

			local function findChips(frame, depth)
				if not frame or depth > 5 then return nil end
				if rawget(frame, "total") and rawget(frame, "chips") then return frame end
				if frame.GetChildren then
					for _, child in ipairs({ frame:GetChildren() }) do
						local hit = findChips(child, depth + 1)
						if hit then return hit end
					end
				end
				return nil
			end
			local chips = findChips(Polestar.UI.GuideFrame.frame, 0)
			local function snapshot()
				local times = {}
				local function capture(fs)
					times[#times + 1] = { text = fs:GetText(), font = { fs:GetFont() } }
				end
				if chips then
					for _, chip in ipairs(chips.chips) do capture(chip.time) end
					capture(chips.total)
				end
				local T = Polestar.Theme
				emit({ badCount = #badFontObject, layout = T.LayoutId(), shown = chips and chips:IsShown(),
					times = times, caption = { T.FontSpec("caption", T.TextScale("ui.guideTextSize")) } })
			end
			snapshot()
			-- A rejected font can leave a partial frame without an update script.
			local tick = chips and chips:GetScript("OnUpdate")
			if not tick then return end
			Polestar.Set("ui.font", "inter")
			Polestar.Set("ui.guideTextSize", 1.3)
			stub.advance(0.2)
			Polestar.Nav.travel.Progress = function() return 24, 170 end
			tick(chips, 1.1)
			snapshot()

			-- A full row at the larger text size must leave room for the total.
			for i = 3, 5 do LEGS[i] = LEGS[2] end
			local function fit(width)
				chips:SetWidth(width)
				tick(chips, 1.1)
				local visible = 0
				for _, c in ipairs(chips.chips) do
					if c.time:IsShown() then visible = visible + 1 end
					assert(c.icon:IsShown() == c.time:IsShown())
					assert(c.sep:IsShown() == (c.time:IsShown() and c ~= chips.chips[1]))
				end
				local _, _, _, right = chips.total:GetPoint()
				local _, _, _, left = chips.more:GetPoint()
				emit({ visible = visible, shown = chips:IsShown(), more = chips.more:IsShown() and chips.more:GetText(),
					fits = left and left + chips.more:GetStringWidth() < width + right - chips.total:GetStringWidth() })
			end
			fit(260)
			fit(560)`,
	}).emitted;

	for (const out of [before, after]) {
		assert.equal(out.badCount, 0, 'SetFontObject must never receive a font file path');
		assert.equal(out.layout, 'atlas', 'Atlas layout remains active');
		assert.equal(out.shown, true, 'Journey footer stays visible');
		assert.equal(out.times.length, 3, 'two leg times and the total');
		for (const time of out.times) assert.deepEqual(time.font, out.caption, 'time uses the guide window chip font');
	}
	assert.notEqual(before.caption[0], after.caption[0], 'changed face');
	assert.notEqual(before.caption[1], after.caption[1], 'changed guide text size');
	assert.deepEqual(before.times.map(t => t.text), ['0:25', '1:00', '1:25']);
	assert.deepEqual(after.times.map(t => t.text), ['0:24', '1:00', '1:24']);
	assert.ok(narrow.shown && narrow.visible > 0 && narrow.visible < 5, 'keep the current leg on a narrow window');
	assert.equal(narrow.more, '+' + (5 - narrow.visible));
	assert.ok(narrow.fits, 'the remaining count clears the total');
	assert.ok(wide.shown && wide.visible === 5 && !wide.more, 'show all five again when they fit');
});
