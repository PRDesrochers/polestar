'use strict';
// #7061: a player can hide the warning on a collect step and keep the junk button.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

function run(script) {
	return runAddon({
		stubs: ['stub_world.lua', 'stub_ui.lua'],
		addons: ['Polestar', 'Polestar_Skins'],
		script: `
			Polestar.UI.LoadOptions()
			uistub.install()
			stub.login()
			uistub.openTabs({ { uistub.elwynn, 3 } }, 1)
			${script}
		`,
	}).emitted;
}

test('the bag warning is searchable under Vendors and follows the Bag space switch', () => {
	const [out] = run(`
		local function find(query)
			for _, group in ipairs(Polestar.UI.Options.Search(query)) do
				for _, c in ipairs(group.controls) do
					if c.key == "qol.bagsBanner" then return c, group.title end
				end
			end
		end
		local c, title = find("bag warning")
		assert(c and find("bag space") and find("inventory") and find("your bags are full"))
		local enabled = not c.disabled()
		Polestar.Set("qol.bagSpace", false)
		emit({ title, c.section, c.child, enabled, c.disabled() })
	`);
	assert.deepEqual(out, ['Quality of Life › Vendors', 'Bags', true, true, true]);
});

test('the guide warning toggles independently of the junk button and both stay hidden in Lite Mode', () => {
	const [defaults, states] = run(`
		local Q = Polestar.QoL
		local banner = Polestar.UI.GuideFrame.parts.banner
		emit({ Polestar.GetDefault("qol.bagsBanner"), Polestar.Get("qol.bagsBanner") })
		local free = 0
		Q.Space.Count = function() return free, 16 end
		Q.Space.Cheapest = function() return { bag = 0, slot = 1, id = 2, count = 2, value = 14, link = "[Broken Fang]" } end
		Q.Space.Refresh()
		stub.advance(0.3)
		-- Each sample records the warning, the button, the low-space flag and non-quiet bag events.
		local states, fired = {}, 0
		Polestar.On("BAG_SPACE", function(quiet) if not quiet then fired = fired + 1 end end)
		local function check(name)
			stub.advance(0.3)
			states[name] = { banner:IsShown() and banner.Text:GetText():find("Your bags are full.", 1, true) == 1,
				Q.Buttons.bag:IsShown(), Q.Space.Low(), fired }
			fired = 0
		end
		check("default")
		Polestar.Set("qol.bagsBanner", false)
		check("off")
		Polestar.Set("qol.bagsBanner", true)
		check("on")
		Polestar.SetLiteMode(true)
		check("lite")
		Polestar.SetLiteMode(false)
		check("full")
		Polestar.Set("qol.bagSpace", false)
		check("disabled")
		Polestar.Set("qol.bagSpace", true)
		check("enabled")
		free = 5
		Q.Space.Refresh()
		check("room")
		Polestar.Set("qol.bagsBanner", false)
		check("quiet")
		free = 0
		Q.Space.Refresh()
		check("refilled")
		emit(states)
	`);
	assert.deepEqual(defaults, [true, true]);
	assert.deepEqual(states.default, [true, true, true, 0]);
	assert.deepEqual(states.off, [false, true, true, 1]);
	assert.deepEqual(states.on, [true, true, true, 1]);
	assert.deepEqual(states.lite, [false, false, false, 1]);
	assert.deepEqual(states.full, [true, true, true, 1]);
	assert.deepEqual(states.disabled, [false, false, false, 1]);
	assert.deepEqual(states.enabled, [true, true, true, 1]);
	assert.deepEqual(states.room, [false, false, false, 1]);
	assert.deepEqual(states.quiet, [false, false, false, 0]);
	assert.deepEqual(states.refilled, [false, true, true, 1]);
});
