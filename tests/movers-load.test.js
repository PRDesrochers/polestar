'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ADDONS, runAddon, tocFiles } = require('./helpers/lua');

test('the frame editor ships at the current version and only runs after its registry', () => {
	const fields = (name) => Object.fromEntries([...fs.readFileSync(path.join(ADDONS, name, name + '.toc'), 'utf8').matchAll(/^## (\w+): (.+)$/gm)].map(([, k, v]) => [k, v]));
	const editor = fields('Polestar_Movers');
	const core = fields('Polestar');
	for (const field of ['Version', 'Interface', 'Category']) assert.equal(editor[field], core[field], field);
	assert.equal(editor.LoadOnDemand, '1');
	assert.equal(editor.Dependencies, 'Polestar, Polestar_Options');
	assert.deepEqual(tocFiles('Polestar_Movers'), [path.join(ADDONS, 'Polestar_Movers', 'Editor.lua')]);
});

function run(script) {
	return runAddon({ addons: ['Polestar'], stubs: ['stub_world.lua'], login: true, script: `
		local M = Polestar.Movers
		local load, calls = C_AddOns.LoadAddOn, 0
		local function intercept(f)
			function C_AddOns.LoadAddOn(name)
				if name ~= "Polestar_Movers" then return load(name) end
				calls = calls + 1
				return f(name)
			end
		end
		Polestar.Fire("SHOW_OPTIONS")
		stub.advance(0.5)
		local O = Polestar.UI.Options
		${script}
	` }).emitted[0];
}

for (const [why, result] of Object.entries({
	disabled: 'return nil, "DISABLED"',
	error: 'error("load failed")',
	incomplete: 'return true',
	secret: 'return nil, hidden',
	secretError: 'error(hidden)',
})) {
	test('Move keeps Settings open when the editor cannot start, ' + why, () => {
		const out = run(`
			local hidden = setmetatable({}, { __tostring = function() error("secret read") end })
			function issecretvalue(v) return v == hidden end
			intercept(function() ${result} end)
			local ok = O.MoveFrame("guide")
			local msg = stub.messages[#stub.messages] or ""
			emit({ ok == false, PolestarOptions:IsShown(), not M.IsUnlocked(), calls, msg:find("Polestar_Movers") ~= nil })
		`);
		assert.deepEqual(out, [true, true, true, 1, true]);
	});
}

test('a failed reset leaves every saved position intact', () => {
	const out = run(`
		intercept(function() return nil, "DISABLED" end)
		Polestar.Set("ui.pos", { 210, 510 })
		O.ResetPositions()
		emit({ calls, Polestar.Get("ui.pos") or false })
	`);
	assert.deepEqual(out, [1, [210, 510]]);
});

test('combat blocks Move and Reset without loading the editor and a later unlock succeeds once', () => {
	const out = run(`
		intercept(load)
		stub.inCombat = true
		SlashCmdList.POLESTAR("unlock")
		assert(not O.MoveFrame("guide") and PolestarOptions:IsShown())
		O.ResetPositions()
		local msg = stub.messages[#stub.messages]
		assert(calls == 0 and not M.IsUnlocked())
		stub.inCombat = false
		SlashCmdList.POLESTAR("unlock")
		assert(M.IsUnlocked())
		M.Lock()
		assert(M.Unlock())
		M.Lock()
		Polestar.Set("ui.pos", { 210, 510 })
		stub.inCombat = true
		O.ResetPositions()
		assert(Polestar.Get("ui.pos")[1] == 210)
		stub.inCombat = false
		O.ResetPositions()
		assert(not Polestar.Get("ui.pos"))
		emit({ calls, msg:find("combat") ~= nil })
	`);
	assert.deepEqual(out, [1, true]);
});

test('a secret load result is neither trusted nor recorded as a successful load', () => {
	const out = run(`
		local hidden = {}
		function issecretvalue(v) return v == hidden end
		intercept(function() return hidden end)
		local ok = M.Unlock()
		local recorded = false
		for _, entry in ipairs(Polestar.LoginStamps.loads) do
			if entry.name == "Polestar_Movers" then recorded = true end
		end
		emit({ ok, recorded })
	`);
	assert.deepEqual(out, [false, false]);
});

test('all registered frames move and reset across skins, styles and UI scales', () => {
	for (const scale of [0.64, 1, 1.5]) {
		const [count] = runAddon({
			addons: ['Polestar', 'Polestar_Skins'],
			stubs: ['stub_world.lua'],
			script: `
				UIParent:SetScale(${scale})
				stub.login()
				local M, T = Polestar.Movers, Polestar.Theme
				T._testShowHidden = true
				T.LoadInstalledSkins()
				Polestar.Set("ui.launcher", true)
				Polestar.Set("toasts.headsup.place", "free")
				local keys = M.Keys()
				assert(not C_AddOns.IsAddOnLoaded("Polestar_Movers"))
				for _, id in ipairs(T.SKIN_ORDER) do
					Polestar.Set("ui.skin", id)
					for _, style in ipairs({ "standard", "transparent" }) do
						Polestar.Set("ui.style", style)
						stub.advance(0.2)
						assert(M.Unlock("guide") and M.Selected() == "guide")
						local bar = PolestarMoversBar
						assert(bar:IsShown() and bar.psSkin.skin:match("^[^/]+") == id, id)
						for _, key in ipairs(keys) do
							-- Stacked alerts share a box in place of their own.
							Polestar.Set("toasts.stack", key == "toastLine")
							local box = M.Box(key)
							local _, _, w, h = M.Rect(key)
							assert(box and box:IsShown() and box:GetWidth() == w and box:GetHeight() == h, key)
							assert(M.MoveTo(key, 100, 120), key)
							local x, y = M.Rect(key)
							assert(math.abs(x - 100) <= 2 and math.abs(y - 120) <= 2, key)
							assert(M.Reset(key), key)
						end
						M.Lock()
					end
				end
				Polestar.SetLiteMode(true)
				assert(M.Unlock("arrow") and M.Selected() == "arrow")
				assert(M.MoveTo("arrow", 140, 180) and M.Reset("arrow"))
				M.Lock()
				emit(#T.SKIN_ORDER)
			`,
		}).emitted;
		assert.ok(count >= 34);
	}
});
