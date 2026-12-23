'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LOCALE_CODES } = require('../tools/lib/i18n/locales');
const { runAddon, ADDONS, tocFiles } = require('./helpers/lua');

test('Lookup ships as a matching load-on-demand companion with only its window', () => {
	const fields = (name) => Object.fromEntries([...fs.readFileSync(path.join(ADDONS, name, name + '.toc'), 'utf8')
		.matchAll(/^## (\w+): (.+)$/gm)].map(([, key, value]) => [key, value]));
	const core = fields('Polestar');
	const lookup = fields('Polestar_Lookup');
	for (const key of ['Interface', 'Version', 'Category', 'IconTexture']) {
		assert.ok(core[key], key);
		assert.equal(lookup[key], core[key], key);
	}
	assert.equal(lookup.Group, 'Polestar');
	assert.equal(lookup.Dependencies, 'Polestar');
	assert.equal(lookup.LoadOnDemand, '1');
	assert.deepEqual(tocFiles('Polestar_Lookup'), [path.join(ADDONS, 'Polestar_Lookup/UI/LookupWindow.lua')]);
});

function run(script) {
	return runAddon({ stubs: ['stub_world.lua'], addons: ['Polestar'], login: true, script }).emitted[0];
}

test('Lite mode blocks the first open, including a request left over from combat', () => {
	const out = run(`
		stub.inCombat = true
		Polestar.UI.ShowLookup({ query = "saber" })
		Polestar.SetLiteMode(true)
		stub.inCombat = false
		stub.fire("PLAYER_REGEN_ENABLED")
		Polestar.UI.Picker.ShowSection("Lookup")
		Polestar.UI.ShowLookup()
		emit({ loaded = C_AddOns.IsAddOnLoaded("Polestar_Lookup"), section = Polestar.UI.Picker.Section() })`);
	assert.deepEqual(out, { loaded: false, section: 'Guides' });
});

test('a failed or incomplete addon load leaves Guides intact without triggering another load', () => {
	for (const fail of ['error("failed")', 'return true', 'return false, secret']) {
		const out = run(`
			local secret = {}
			issecretvalue = function(value) return rawequal(value, secret) end
			local loads, load = 0, C_AddOns.LoadAddOn
			function C_AddOns.LoadAddOn(name)
				if name == "Polestar_Lookup" then loads = loads + 1; ${fail} end
				return load(name)
			end
			Polestar.UI.ShowPicker()
			Polestar.UI.ShowLookup()
			Polestar.UI.Picker.ShowSection("Lookup")
			emit({ loads = loads, section = Polestar.UI.Picker.Section() })`);
		assert.deepEqual(out, { loads: 1, section: 'Guides' });
	}
});

test('the first open and recovery messages are translated in every interface language', () => {
	const keys = ['UI/Packs.lua', 'UI/Lookup.lua'].flatMap((file) => [...fs.readFileSync(path.join(ADDONS, 'Polestar', file), 'utf8')
		.matchAll(/L\["([^"]*(?:Lookup cannot open|Lookup opens when combat|Lookup could not be loaded)[^"]*)"\]/g)].map((m) => m[1]));
	assert.equal(keys.length, 4);
	for (const language of LOCALE_CODES) {
		const text = fs.readFileSync(path.join(ADDONS, 'Polestar_' + language, 'Interface.lua'), 'utf8');
		for (const key of keys) assert.ok(text.includes('L["' + key + '"] = "'), language + ' ' + key);
	}
});

test('a section loader must register a working section before the hub changes pages', () => {
	const out = run(`
		local UI = Polestar.UI
		UI.ShowPicker()
		UI.RegisterSection({ key = "Incomplete", load = function() return true end })
		UI.Picker.ShowSection("Incomplete")
		emit(UI.Picker.Section())`);
	assert.equal(out, 'Guides');
});

test('the first slash command loads Lookup once and the window follows every bundled look', () => {
	const [out] = runAddon({
		stubs: ['stub_world.lua'],
		addons: ['Polestar', 'Polestar_Skins'],
		login: true,
		script: `
			local T, UI = Polestar.Theme, Polestar.UI
			local loads, load = 0, C_AddOns.LoadAddOn
			function C_AddOns.LoadAddOn(name)
				if name == "Polestar_Lookup" then loads = loads + 1 end
				return load(name)
			end
			SlashCmdList.POLESTAR("lookup saber")
			local LK = UI.Lookup
			assert(LK.Query() == "saber")
			local checks = 0
			for _, skin in ipairs(T.SkinChoices()) do
				Polestar.Set("ui.skin", skin.value)
				assert(T.SkinId() == skin.value, skin.value)
				for _, style in ipairs({ "standard", "transparent" }) do
					Polestar.Set("ui.style", style)
					for _, scale in ipairs({ 0.64, 1, 1.5 }) do
						UIParent:SetScale(scale)
						UI.Picker.ShowSection("Guides")
						UI.Picker.ShowSection("Lookup")
						assert(LK.root:IsVisible() and LK.details:IsVisible(), skin.value)
						assert(UI.Picker.ActiveSection().detailPane() == LK.details)
						checks = checks + 1
					end
				end
			end
			UI.ToggleLookup()
			Polestar.SetLiteMode(true)
			UI.ShowLookup()
			assert(not PolestarPicker:IsShown())
			emit({ loads = loads, checks = checks })`,
	}).emitted;
	assert.equal(out.loads, 1);
	assert.ok(out.checks >= 34 * 2 * 3, String(out.checks));
});
