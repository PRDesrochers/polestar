'use strict';
// `/polestar toggle <setting>` and `/polestar set <setting> on|off` (Core/Commands.lua): a switch by its key, for a
// macro or a key bind. Anything else is refused with a line, and nothing is stored.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

const USAGE = 'Usage: /polestar toggle <setting> or /polestar set <setting> [on/off]. Use a switch key from /polestar report. Change switches out of combat.';
const KEY = 'behavior.autoAccept'; // a switch Core registers, on by default

// Core on the stub world. `said`: what the commands printed, in order; `value`: the switch's value; `stored`:
// what the saved settings hold under a path (nil for none).
function run(script) {
	return runAddon({
		stubs: ['stub_world.lua'],
		saved: { Polestar: 'PolestarCharDB = { schema = 1 }' },
		addons: [{ name: 'Polestar', files: ['Core/Core.xml'] }],
		script: `said = {}
			Polestar.Print = function(text) said[#said + 1] = text end
			stub.login()
			-- What the login itself said (Core alone: the install is incomplete) is not looked at.
			said = {}
			${script}`,
	}).emitted;
}

test('toggle switches a setting and says how it is now; set sets it, or says how it is with no value', () => {
	const [out] = run(`
		Polestar.RunCommand("toggle ${KEY}")
		local a = { said[1], Polestar.Get("${KEY}") }
		Polestar.RunCommand("toggle ${KEY}")
		local b = { said[2], Polestar.Get("${KEY}") }
		Polestar.RunCommand("set ${KEY} off")
		Polestar.RunCommand("set ${KEY} ON")
		local c = { said[3], said[4], Polestar.Get("${KEY}") }
		Polestar.RunCommand("set ${KEY}")
		local d = { said[5], Polestar.Get("${KEY}") }
		emit({ a = a, b = b, c = c, d = d, total = #said })`);
	assert.deepEqual([out.a, out.b], [[`${KEY}: off`, false], [`${KEY}: on`, true]]);
	assert.deepEqual(out.c, [`${KEY}: off`, `${KEY}: on`, true], 'on and off in any case');
	assert.deepEqual(out.d, [`${KEY}: on`, true], 'no value: said, not changed');
	assert.equal(out.total, 5);
});

test('a change made by the commands is a change like any other, and the commands are quiet while Polestar is hidden', () => {
	const [out] = run(`
		local changes = {}
		Polestar.On("SETTING_CHANGED", function(path, value) changes[#changes + 1] = path .. "=" .. tostring(value) end)
		Polestar.RunCommand("set ${KEY} off")
		local changed = table.concat(changes, " ")
		Polestar.SetHidden(true)
		Polestar.RunCommand("toggle ${KEY}")
		emit({ changed = changed, hidden = Polestar.Hidden(), back = Polestar.Get("${KEY}") })`);
	assert.equal(out.changed, `${KEY}=false`, 'SETTING_CHANGED once, with the new value');
	assert.deepEqual([out.hidden, out.back], [true, true], 'setting from a macro does not show a hidden Polestar');
});

test('a key that is no setting, or not a switch, is refused with a line and nothing is stored', () => {
	const [out] = run(`
		local before = Polestar.Get("behavior.routeChoice")
		Polestar.RunCommand("toggle no.such.key")
		Polestar.RunCommand("set behavior.routeChoice off")
		Polestar.RunCommand("toggle behavior")
		Polestar.RunCommand("toggle ui")
		local stored = Polestar.DB().settings.no == nil and "none" or "a table"
		-- A value under a key Polestar never registered is not a setting either.
		Polestar.Set("no.junk", true)
		Polestar.RunCommand("toggle no.junk")
		emit({ said = { said[1], said[2], said[3], said[4], said[5] }, total = #said,
			choice = Polestar.Get("behavior.routeChoice") == before, stored = stored,
			junk = Polestar.GetStored("no.junk") })`);
	assert.deepEqual(out.said, [
		"No setting 'no.such.key'.",
		'behavior.routeChoice is not a switch: set it in the settings window.',
		'behavior is not a switch: set it in the settings window.',
		'ui is not a switch: set it in the settings window.',
		"No setting 'no.junk'.",
	]);
	assert.equal(out.total, 5);
	assert.deepEqual([out.choice, out.stored, out.junk], [true, 'none', true], 'the choice is as it was; the unknown key stored nothing; a value under an unregistered key is not a setting');
});

test('a word that is not on or off, or no setting at all, prints the usage and changes nothing', () => {
	const [out] = run(`
		Polestar.RunCommand("toggle")
		Polestar.RunCommand("set ${KEY} maybe")
		Polestar.RunCommand("set ${KEY} 1")
		Polestar.RunCommand("set ${KEY} false")
		Polestar.RunCommand("set ${KEY} off now")
		Polestar.RunCommand("toggle ${KEY} please")
		emit({ said = said, value = Polestar.Get("${KEY}") })`);
	assert.deepEqual(out.said, Array(6).fill(USAGE));
	assert.equal(out.value, true);
});

test('only canonical keys reach the saved settings and their listeners', () => {
	const [out] = run(`
		local changes = {}
		Polestar.On("SETTING_CHANGED", function(path) changes[#changes + 1] = path end)
		for _, path in ipairs({ ".${KEY}", "behavior..autoAccept", "${KEY}.", ".", "${KEY}|r" }) do
			Polestar.RunCommand("toggle " .. path)
			Polestar.RunCommand("set " .. path .. " off")
		end
		emit({ changes = #changes, unchanged = Polestar.GetStored("${KEY}") == nil, replies = #said })`);
	assert.deepEqual(out, { changes: 0, unchanged: true, replies: 10 });
});

test('saved values and layout overrides cannot turn other settings into switches', () => {
	const [out] = run(`
		Polestar.RegisterDefaults("test", { scale = 1, check = true, layered = false, nested = { flag = false } })
		Polestar.Set("behavior.routeChoice", true)
		Polestar.Set("test.scale", false)
		Polestar.Set("test.check", "on")
		Polestar.Set("test.nested", "bad")
		Polestar.SetLayoutDefaults({ ["test.unknown"] = true, ["test.scale"] = true, ["test.layered"] = 1 })
		local changes = 0
		Polestar.On("SETTING_CHANGED", function() changes = changes + 1 end)
		for _, path in ipairs({ "behavior.routeChoice", "test.scale", "test.check", "test.layered", "test.unknown", "test.nested.flag" }) do
			Polestar.RunCommand("toggle " .. path)
			Polestar.RunCommand("set " .. path .. " on")
		end
		emit({ changes = changes, replies = #said, parent = Polestar.GetStored("test.nested") })`);
	assert.deepEqual(out, { changes: 0, replies: 12, parent: 'bad' });
});

test('combat permits a query but neither command writes or queues a change', () => {
	const [out] = run(`
		local changes = 0
		Polestar.On("SETTING_CHANGED", function() changes = changes + 1 end)
		InCombatLockdown = function() return true end
		Polestar.RunCommand("toggle ${KEY}")
		Polestar.RunCommand("set ${KEY} off")
		Polestar.RunCommand("set ${KEY}")
		InCombatLockdown = function() return false end
		stub.fire("PLAYER_REGEN_ENABLED")
		emit({ changes = changes, said = said, value = Polestar.Get("${KEY}") })`);
	assert.equal(out.changes, 0);
	assert.equal(out.value, true);
	assert.match(out.said[0], /combat/i);
	assert.match(out.said[1], /combat/i);
	assert.equal(out.said[2], `${KEY}: on`);
});

test('nested switches respect layout defaults and report each change once', () => {
	const [out] = run(`
		Polestar.RegisterDefaults("test", { nested = { flag = false } })
		local key = "test.nested.flag"
		Polestar.SetLayoutDefaults({ [key] = true })
		local changes = {}
		Polestar.On("SETTING_CHANGED", function(path, value) changes[#changes + 1] = path .. "=" .. tostring(value) end)
		SlashCmdList.POLESTAR("set " .. key .. " OFF")
		SlashCmdList.POLESTAR("set " .. key .. " off")
		SlashCmdList.POLESTAR("set " .. key)
		SlashCmdList.POLESTAR("toggle " .. key)
		emit({ changes = changes, reset = Polestar.GetStored(key) == nil })`);
	assert.deepEqual(out, { changes: ['test.nested.flag=false', 'test.nested.flag=true'], reset: true });
});

test('only switches accept changes, including when colours, positions, sizes and lists default to false', () => {
	const [out] = runAddon({
		stubs: ['stub_ui.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Nav/Nav.xml', 'Quests/Quests.xml',
			'Gear/Gear.xml', 'Maps/Maps.xml', 'QoL/QoL.xml', 'Lookup/Lookup.xml', 'Dungeons/Dungeons.xml', 'UI/UI.xml', 'Rares/Rares.xml'] }],
		script: `uistub.install()
			stub.login()
			Polestar.UI.LoadOptions()
			local switches = {}
			local paths = { "groupFinder.panelWidth", "guideWindow.tipPadding", "maps.timerPos", "ui.optionsSize",
				"rares.ignored", "toasts.transport.point", "toasts.headsup.pos" }
			for _, c in ipairs(Polestar.UI.Options.AllControls()) do
				if c.key and c.kind == "toggle" and type(Polestar.GetBaseDefault(c.key)) == "boolean" then
					switches[#switches + 1] = c.key
				elseif c.key and Polestar.GetBaseDefault(c.key) == false then
					paths[#paths + 1] = c.key
				end
			end
			local writes = {}
			Polestar.Set = function(path) writes[#writes + 1] = path end
			for _, path in ipairs(paths) do
				Polestar.RunCommand("toggle " .. path)
				Polestar.RunCommand("set " .. path .. " on")
			end
			local refused = table.concat(writes, ", ")
			for _, path in ipairs(switches) do
				writes = {}
				Polestar.RunCommand("toggle " .. path)
				assert(#writes == 1 and writes[1] == path, path)
			end
			emit({ count = #paths, switches = #switches, writes = refused })`,
	}).emitted;
	assert.ok(out.count > 30);
	assert.ok(out.switches > 200);
	assert.equal(out.writes, '');
});
