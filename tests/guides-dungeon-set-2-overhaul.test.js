'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OFFICIAL_DIR } = require('../tools/lib/dsl/project');
const { needs } = require('./helpers/data');
const { skip, refData, goals, engineRun } = require('./helpers/guides-reported');

// Alliance and Horde exchanges, then one dropper per slot in quest objective order.
// The entrance test pins the destinations. Check the named wing too, as the Spire shares a portal.
const sources = {
	druid: [[84147, 84163, 84179, 84195], [84155, 84171, 84187, 84203], [10464, 10507, 10516, 10596, 10440, 10268, 1853, 10363]],
	hunter: [[84148, 84164, 84180, 84196], [84156, 84172, 84188, 84204], [9096, 10366, 9237, 10437, 10440, 9568, 1853, 10363]],
	mage: [[84149, 84165, 84181, 84197], [84157, 84173, 84189, 84205], [10372, 10425, 11261, 10558, 10440, 10508, 1853, 10363]],
	paladin: [[84150, 84166, 84182, 84198], [97411, 97412, 97413, 97414], [10504, 10408, 10808, 10813, 10440, 10430, 1853, 10363]],
	priest: [[84151, 84167, 84183, 84199], [84158, 84174, 84190, 84206], [10423, 9818, 10811, 10438, 10440, 10264, 1853, 10363]],
	rogue: [[84152, 84168, 84184, 84200], [84159, 84175, 84191, 84207], [10505, 10318, 9236, 11622, 10440, 10997, 1853, 10363]],
	shaman: [[97447, 97448, 97449, 97450], [84160, 84176, 84192, 84208], [10413, 10083, 9816, 9196, 10440, 10339, 1853, 10363]],
	warlock: [[84153, 84169, 84185, 84201], [84161, 84177, 84193, 84209], [9817, 10400, 10901, 10436, 10440, 10503, 1853, 10363]],
	warrior: [[84154, 84170, 84186, 84202], [84162, 84178, 84194, 84210], [10319, 10414, 10439, 10506, 10440, 10429, 1853, 10363]],
};
const lower = new Set([10596, 10268, 9237, 9568, 9236, 9196]);
const guide = (cls) => `forever/class/${cls}/dungeon-set-2.guide`;
const at = (g) => [g.map, g.x, g.y, g.z];
const spire = [1428, 32.9, 25.3, 286];
const depths = [1427, 26.8, 72.6, 167];
const visible = (s) => s.goals.filter((g) => g.t === 'note').map((g) => g.text).join(' ');

// As in guides-caves, only the release build has the profession trainer data.
const release = !needs('professions.json');

// The public build lacks some class exchanges. Read their objective order and
// the title needed by the turn-in from the committed database. Keep every
// existing row and always exercise the complete release data as supplied.
function exchangeData() {
	const data = refData();
	if (release) return data;
	const exchanges = Object.values(sources).flatMap(([alliance, horde]) => [...alliance, ...horde]);
	const missing = new Set(exchanges.filter((q) => !data.quests[q]));
	if (!missing.size) return data;
	const read = (table) => fs.readFileSync(path.join(__dirname, '../forever-db/data', table + '.jsonl'), 'utf8')
		.trim().split('\n').map((line) => JSON.parse(line));
	const quests = { ...data.quests };
	for (const { id, title } of read('quest')) {
		if (missing.has(id)) quests[id] = { id, title, objectives: [] };
	}
	for (const { quest, n, kind, target, count } of read('quest_objective')) {
		if (missing.has(quest)) quests[quest].objectives[n - 1] = { type: kind, id: target, count };
	}
	return Object.assign(Object.create(data), { quests });
}
const data = !skip && exchangeData();

for (const [cls, [alliance, horde, droppers]] of Object.entries(sources)) {
	test(`#7019 ${cls}: eight independent runs per faction, with the source on the active goal`, { skip }, () => {
		const rows = goals(guide(cls));
		const { quests, items, npcs } = data;
		assert.ok(!rows.some(({ goal: g }) => g.t === 'enter' && !g.optional));
		for (const [side, exchanges] of [['Alliance', alliance], ['Horde', horde]]) {
			let slot = 0;
			for (const q of exchanges) {
				for (const verb of ['accept', 'turnin']) {
					const r = rows.find(({ goal: g }) => g.quest === q && g.t === verb);
					assert.match(visible(r.step), /bank/i);
					assert.ok(!r.step.goals.some((g) => g.t === 'collect'));
					if (verb === 'accept') {
						const shopping = r.step.goals.filter((g) => g.t === 'auction');
						const pieces = quests[q].objectives.slice(q === exchanges[0] ? 1 : 0);
						assert.deepEqual(shopping.map((g) => g.item), slot < 3 ? pieces.map((o) => o.id) : []);
						assert.ok(shopping.every((g) => g.count === 1 && g.optional));
					} else if (q === exchanges[0]) {
						const travel = rows.find(({ step, goal }) => goal.t === 'goto' && step.when?.some((w) => w.k === 'onquest' && w.q.includes(q)));
						assert.equal(travel.s, r.s - 1);
						const alliance = side === 'Alliance';
						assert.ok(travel.step.when.some((w) => w.k === 'zone' && w.name === (alliance ? 'Winterspring' : 'Silithus')));
						assert.deepEqual(at(travel.goal).slice(0, 3), alliance ? [1452, 62.27, 36.56] : [1451, 48.72, 36.73]);
						assert.notEqual(travel.goal.f, 'e');
						assert.match(travel.goal.text, alliance ? /Auberdine.*boat to Menethil Harbor/ : /flight from Cenarion Hold/);
					}
				}
				for (const [i, obj] of quests[q].objectives.entries()) {
					if (q === exchanges[0] && i === 0) continue; // samples
					const matches = rows.filter(({ goal: g }) => g.t === 'collect' && g.quest === q && g.oi === i + 1);
					assert.equal(matches.length, 1, side + ' ' + q + '.' + (i + 1));
					const [{ step, goal: g }] = matches;
					const npc = droppers[slot];
					assert.equal(g.item, obj.id);
					assert.ok(Object.hasOwn(items[g.item].drops.npc, npc));
					assert.deepEqual(step.only.factions, [side]);
					assert.deepEqual(step.goals.filter((x) => !['level', 'note'].includes(x.t)), [g]);
					assert.ok(step.when.some((w) => w.k === 'onquest' && !w.neg && w.q.includes(q)));
					for (const k of ['has', 'equipped']) assert.ok(step.when.some((w) => w.k === k && w.neg && w.item === g.item));
					const wing = g.map === 1428 ? (lower.has(npc) ? 'Lower' : 'Upper') + ' Blackrock Spire'
						: g.map === 1422 ? 'Scholomance' : 'Stratholme';
					if (g.map === 1428) {
						assert.deepEqual(at(g), spire);
						assert.match(g.text, /high portal/);
					}
					if (g.map === 1422) assert.match(g.text, /Caer Darrow/);
					if (g.map === 1423) assert.ok(g.text.includes(g.x === 41.6 ? 'service gate' : 'main gate'));
					for (const label of [wing, items[g.item].name]) {
						assert.ok(step.title.includes(label), step.title);
						assert.ok(g.text.includes(label), g.text);
					}
					assert.ok(g.text.includes(npcs[npc].name), g.text);
					assert.equal(g.group.size, wing.startsWith('Upper') ? 10 : 5);
					assert.equal(g.text.includes('or buy it at auction'), slot < 3);
					if (slot < 3) assert.ok(!step.when.some((w) => w.k === 'group'));
					slot++;
				}
			}
			assert.equal(slot, 8);
		}
	});

	test(`#7019 ${cls}: gates, separate kings, summons and ghost returns`, { skip }, () => {
		const rows = goals(guide(cls));
		const find = (t, q) => rows.find(({ goal: g }) => g.t === t && g.quest === q);
		const rescue = find('complete', 8945);
		assert.match(rescue.goal.text, /Stratholme service gate.*Baron Rivendare.*45 minutes.*Ysida/);
		assert.match(visible(rescue.step), /Stratholme service gate: reach Baron Rivendare within 45 minutes/);
		for (const { goal: g } of [rescue, find('turnin', 8945), find('accept', 8946)]) {
			assert.deepEqual(at(g).slice(0, 3), [1423, 41.6, 16]);
			assert.notEqual(g.f, 'e');
		}
		assert.match(visible(find('turnin', 8948).step), /Crescent Key/);
		assert.match(find('collect', 8950).goal.text, /Dire Maul West/);
		for (const npc of [16059, 9017]) {
			const { goal: g } = rows.find(({ goal }) => goal.t === 'kill' && goal.npc === npc);
			assert.deepEqual(at(g), depths);
			assert.match(g.text, /Blackrock Depths.*lower portal/);
		}
		assert.notEqual(find('collect', 8949).step, find('turnin', 8949).step);
		const payments = rows.filter(({ goal: g }) => g.quest === 8961 && g.t === 'collect');
		assert.deepEqual(payments.map(({ goal: g }) => [g.oi, g.item]), [[1, 21987], [2, 21988], [3, 279415], [4, 22014]]);
		assert.equal(new Set(payments.map((r) => r.s)).size, 4);
		for (const [i, point] of [depths, spire, [1428, 72.6, 68.8]].entries()) {
			const { step, goal } = payments[i];
			const kill = step.goals[step.goals.indexOf(goal) - 1];
			assert.deepEqual([kill.t, kill.npc, kill.group.size], ['kill', [9017, 9816, 270451][i], [5, 10, 5][i]]);
			for (const g of [kill, goal]) assert.deepEqual(at(g).slice(0, point.length), point);
		}
		assert.match(visible(find('accept', 8970).step), /gives back the Left Piece/);
		const combine = rows.find(({ goal: g }) => g.t === 'use' && g.item === 21984);
		assert.match(combine.goal.text, /Loot the right piece, use the left to join them/);
		assert.deepEqual(combine.step.when.filter((w) => w.k === 'group').map((w) => w.q), [combine.goal.quest, 8970]);
		const amulet = combine.step.goals.find((g) => g.item === 22048);
		assert.deepEqual([amulet.quest, amulet.oi], [combine.goal.quest, combine.goal.oi]);
		assert.match(amulet.text, /Loot the right piece, use the left to join them/);
		for (const { goal: g, step } of rows.filter(({ goal }) => goal.t === 'kill' && [16080, 16097, 16101, 16102, 16118].includes(goal.npc))) {
			const [room, point] = ({
				16080: ["Voone's room", spire], 16097: ['Alzzin', [1444, 64.8, 30]],
				16118: ["Frostwhisper's room", [1422, 69.7, 73.2]],
			})[g.npc] || ["Balnazzar's chamber", [1423, 26.6, 10.6]];
			assert.ok(g.text.includes(room), g.text);
			if (g.map === 1428) assert.match(g.text, /high portal/);
			if (g.map === 1422) assert.match(g.text, /Caer Darrow/);
			for (const x of step.goals.filter((x) => x.map)) assert.deepEqual(at(x).slice(0, point.length), point);
		}
		const visits = rows.filter(({ goal: g }) => g.t === 'turnin' && g.npc === 16033);
		assert.equal(visits.length, 10); // Both faction variants on the first visit.
		assert.equal(new Set(visits.map((r) => r.s)).size, 9);
		for (const { goal, step } of visits) {
			const reveal = step.goals.slice(0, step.goals.indexOf(goal)).find((g) => g.t === 'use' && g.item === 22115 && g.optional);
			assert.ok(reveal);
			assert.deepEqual(at(reveal).slice(0, 3), at(goal).slice(0, 3));
			assert.equal(reveal.f, goal.f);
		}
		assert.match(find('kill', 8995).goal.text, /high portal/);
		assert.match(find('turnin', 8995).goal.text, /amulet.*corpse.*Spirit of Lord Valthalak/);
		const bracers = find('collect', 8994);
		assert.ok(find('accept', 8994).s < bracers.s && bracers.s < find('turnin', 8994).s);
		// The public drop table lacks the Grunt, so the nearest source
		// is a Sentry. Release data must always point to the Grunt.
		const drops = data.items[22138].drops.npc;
		const source = release || Object.hasOwn(drops, 9043) ? 9043 : 9044;
		assert.ok(Object.hasOwn(drops, source));
		assert.deepEqual([bracers.goal.item, bracers.goal.count, bracers.goal.fromId], [22138, 40, source]);
		assert.match(bracers.goal.text, /Scarshield Grunts outside the Blackrock Spire portal/);
		for (const [q, item, count] of [[8950, 14344, 8], [8994, 13512, 1]]) {
			const prep = rows.find(({ goal: g }) => g.t === 'auction' && g.item === item);
			assert.equal(prep.goal.count, count);
			assert.ok(find('accept', q).s < prep.s && prep.s < find('turnin', q).s);
		}
		for (const { goal: g } of [find('turnin', 8995), find('accept', 8996)]) {
			assert.equal(g.npc, 16073);
			assert.deepEqual(at(g), spire);
		}
	});
}

// Use the actual guide blocks. A sentinel keeps the next step observable even after a skip.
function play(q, select, before, answer = 'do') {
	const file = guide('warrior');
	const [header, ...steps] = fs.readFileSync(path.join(OFFICIAL_DIR, file), 'utf8').split(/\n(?=step )/);
	const text = [header, ...steps.filter(select), 'step End\n  task "End"'].join('\n');
	const race = q === 84194 ? 'Orc' : 'Gnome';
	return engineRun(file, { race, raceName: race, faction: race === 'Orc' ? 'Horde' : 'Alliance', cls: 'WARRIOR', className: 'Warrior', level: 60 }, {
		text, before, data,
		after: `Polestar.Set("ui.showNotes", false); Polestar.Set("behavior.groupQuests", "${answer}"); E.AnswerGroup(9015, "${answer}")`,
		script: `local v = E.GetStepView(E.GetStepIndex())
			emit({ title = v.title, goal = v.goals[v.current], point = E.GetWaypoint() })`,
	});
}

for (const q of [84186, 84194]) {
	test(`#7019 Warrior ${q}: only the missing piece leads to Rend, even with tips off`, { skip }, () => {
		const select = (s) => s.includes('quest ' + q + '.');
		const start = `w.accept(${q}, {1,1,1}); w.progress(${q},1,1); w.progress(${q},2,1); `;
		const run = (extra, answer) => play(q, select, start + extra, answer);
		for (const extra of ['', 'w.bank[16733] = 1']) {
			const { goal, point } = run(extra);
			assert.equal(goal.item, 16733);
			assert.match(goal.text, /Upper Blackrock Spire.*Warchief Rend Blackhand.*Spaulders of Valor/);
			assert.equal(point.label, goal.text);
			assert.deepEqual(at(point), spire);
		}
		for (const extra of [`w.progress(${q},3,1)`, 'w.addItem(16733,1)', 'w.equip(16733,true)',
			`w.progress(${q},3,1); w.addItem(16733,1); w.deposit(16733)`, `w.turnIn(${q})`]) {
			assert.equal(run(extra).title, 'End', extra);
		}
		assert.equal(run('', 'skip').title, 'End');
		const early = play(q, select, `w.accept(${q},{1,1,1}); w.progress(${q},3,1); w.equip(16732,true)`);
		assert.equal(early.goal.item, 16734);
		const shoulder = (s) => s.includes('collect 16733 quest ' + q);
		assert.equal(play(q, shoulder, `w.accept(${q},{1,1,1}); w.progress(${q},3,1)`).title, 'End');
		const exchange = play(q, (s) => select(s) || s.includes('turnin ' + q), start + 'w.equip(16733,true)');
		assert.equal(exchange.goal.t, 'turnin');
		assert.equal(exchange.goal.npc, q === 84186 ? 230319 : 230317);
	});
}

test('#7019: a later king drop leaves the earlier fight active and the combined amulet survives reload', { skip }, () => {
	const kings = play(8961, (s) => /quest 8961\.[123]/.test(s), 'w.accept(8961,{1,1,1,1}); w.progress(8961,2,1)');
	assert.equal(kings.goal.npc, 9017);
	const right = (s) => s.includes('use 21984 quest 8990.');
	const ready = 'w.accept(8990,{1,1}); w.progress(8990,1,1); ';
	assert.match(play(8990, right, ready + 'w.addItem(21984,1); w.addItem(22046,1)').goal.text, /join them/);
	assert.equal(play(8990, right, ready + 'w.progress(8990,2,1); w.addItem(22048,1)').title, 'End');
});

test('#7019: with tips off the rescue waypoint names the gate, timer and target', { skip }, () => {
	const { goal, point } = play(8945, (s) => s.includes('complete 8945 '), 'w.accept(8945,{1})');
	assert.equal(goal.quest, 8945);
	assert.match(goal.text, /service gate.*Baron Rivendare.*45 minutes.*Ysida/);
	assert.equal(point.label, goal.text);
	assert.deepEqual(at(point).slice(0, 3), [1423, 41.6, 16]);
});

test('#7019: both gates and the Molten Span reach the Spire ledge on the shipped walking maps', { skip }, () => {
	const { runQueries } = require('../tools/lib/nav/eval/run');
	const frames = require('../data/forever/map-frames.json').forever;
	const world = ([map, x, y, z = null]) => {
		const f = frames[map];
		return [f.top + (f.bottom - f.top) * y / 100, f.left + (f.right - f.left) * x / 100, z];
	};
	const portal = require('../data/codex/entrances.json').entrances.find((e) => e.key === 'blackrock-spire');
	const starts = [...portal.doors.map(at), [1428, 27.06, 24.96, 262]];
	const queries = starts.map((p, i) => ({
		type: 'route', id: 'spire-' + i, map: 0, style: 'balanced', level: 60, keep: true,
		profile: null, danger: null, from: world(p), to: world(at(portal)),
	}));
	const { results } = runQueries({ navDir: path.resolve(__dirname, '../addon/Polestar_Nav'), queries });
	assert.equal(results.length, 3);
	const [x, y, z] = world(spire);
	for (const r of results) {
		assert.ok(r.ok, r.id + ': ' + r.reason);
		const [a, b, c] = r.pts.at(-1);
		assert.ok(Math.hypot(a - x, b - y, c - z) < 3, r.id + ' ends on the portal floor');
		assert.ok(r.yards < 800, r.id + ' stays inside the mountain');
	}
});
