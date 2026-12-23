'use strict';
// The PvP-rank bar and its tooltip expose RP and weekly progress as context.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAddon } = require('./helpers/lua');

test('rank goal bar and tooltip show current RP and weekly cap data', () => {
	const { emitted } = runAddon({
		stubs: ['stub_ui.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'UI/UI.xml'] }],
		script: `uistub.install()
			stub.login()
			uistub.setGuide(uistub.elwynn, 3)
			local GF = Polestar.UI.GuideFrame
			GF.Update()
			local row
			for _, candidate in ipairs(GF.rows) do
				if candidate:IsShown() and type(candidate.psGoal) == "table" then row = candidate; break end
			end
			assert(row, "no visible fixture goal row")
			row.psGoal = {
				t = "pvprank", status = "active", text = "Reach PvP rank 4",
				progress = {
					cur = 0, max = 4, kind = "pvprank", rankPoints = 615,
					rankPointsThreshold = 750, rankPointsRemaining = 135,
					totalRankPoints = 615, weeklyRankCeiling = 11, weeklyCapped = false,
				},
			}
			local fraction, label = Polestar.UI.GoalBar(row.psGoal)
			stub.RunScript(row, "OnEnter")
			emit({ fraction = fraction, label = label, lines = GameTooltip.lines })`,
	});
	const [view] = emitted;
	assert.ok(view.label.includes('PvP rank 0/4'));
	assert.ok(view.label.includes('615/750 RP'));
	assert.equal(view.fraction, 0);
	assert.ok(view.lines.some((line) => line.startsWith('Rank Points | 615/750 RP (135 remaining)')), view.lines.join('\n'));
	assert.ok(view.lines.some((line) => line.startsWith('Total Rank Points | 615')), view.lines.join('\n'));
	assert.ok(view.lines.some((line) => line.startsWith('Weekly rank ceiling | 11')), view.lines.join('\n'));
	assert.ok(view.lines.some((line) => line.startsWith('Weekly cap | Not reached')), view.lines.join('\n'));
});
