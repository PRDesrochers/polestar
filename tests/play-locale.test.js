'use strict';
// `play --locale` (#2819): the playground as a client in another language.
// The language folder loads as the game loads it: the interface strings
// (Interface.lua), the guide texts (Texts.lua) and the game's names
// (Names.lua). Without the flag the client is English, as before.
// Needs data/forever and Lua (the playground does); skips without them.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { needs } = require('./helpers/data');
const { quiet } = require('./helpers/cli');
const { tmpdir } = require('./helpers/tmp');

const skip = needs('races.json');

// What a language folder's file says, read from the file: a reworded translation is no failure here.
function shipped(locale, file, re) {
	const m = re.exec(fs.readFileSync(path.join(__dirname, '..', 'addon', `Polestar_${locale}`, file), 'utf8'));
	assert.ok(m, `Polestar_${locale}/${file}: ${re}`);
	return m[1];
}
const DUNGEONS = /^L\["Dungeons"\] = "(.+)"$/m;

// What a session shows: a string of the interface, a quest's and an NPC's
// name, and a guide text (the first note of the Elwynn Forest guide).
const ASK = `local G, N = Polestar.Guides, Polestar.Names
Polestar.Engine.SetGuide("forever/alliance/human/01-elwynn-forest")
stub.advance(1)
local g, note = G.Get("forever/alliance/human/01-elwynn-forest"), nil
for _, s in ipairs(g.steps) do
	for _, goal in ipairs(s.goals or s) do if type(goal) == "table" and not note and goal.note then note = goal.note end end
	if note then break end
end
return { client = GetLocale(), shown = N.Language(), label = Polestar.L["Dungeons"], quest = N.Quest(7), npc = N.Npc(197), note = note }`;

async function ask(opts, fn = () => {}) {
	const { Session } = require('../tools/play/session');
	const s = new Session({ dataDir: tmpdir('polestar-play-locale-'), ...opts });
	await s.start();
	try {
		const r = await s.call(ASK);
		assert.ok(r.ok, r.error);
		const frame = await s.act({ type: 'open', what: 'hub' });
		assert.deepEqual(frame.errors, []);
		await fn(frame, s);
		return r.value;
	} finally {
		await s.stop({ save: false });
	}
}

test('--locale ptBR loads its Interface, Texts and Names; without it the client is English', { skip, timeout: 120000 }, async () => {
	const en = await ask({});
	assert.deepEqual([en.client, en.shown, en.label, en.quest, en.npc], ['enUS', 'enUS', 'Dungeons', undefined, undefined]);
	assert.ok(en.note, 'the guide has a note to compare');

	const pt = await ask({ locale: 'ptBR' });
	assert.deepEqual([pt.client, pt.shown], ['ptBR', 'ptBR']);
	assert.equal(pt.label, shipped('ptBR', 'Interface.lua', DUNGEONS), 'Interface.lua');
	assert.equal(pt.quest, shipped('ptBR', 'Names.lua', /R\("quest", 1,[^]*?\n7\t(.+)\n/), 'Names.lua, a quest');
	assert.equal(pt.npc, shipped('ptBR', 'Names.lua', /R\("npc",[^]*?\n197\t(.+)\n/), 'Names.lua, an NPC');
	assert.ok(pt.note && pt.note !== en.note, `Texts.lua: "${pt.note}"`);
});

test('Turkish, which no game client has, is an English client with the Language setting on it', { skip, timeout: 120000 }, async () => {
	const tr = await ask({ locale: 'trTR' });
	assert.deepEqual([tr.client, tr.shown, tr.label], ['enUS', 'trTR', shipped('trTR', 'Interface.lua', DUNGEONS)]);
});

test('characters the bundled faces lack are drawn in the browser\'s font, in another language only', { skip, timeout: 120000 }, async () => {
	await ask({ locale: 'zhCN' }, (f) => assert.match(f.svg, /<text [^>]*>[\u4e00-\u9fff]<\/text>/));
	await ask({}, (f) => assert.doesNotMatch(f.svg, /<text /));
	// Cyrillic is in the faces: drawn from them, and measured by their own widths.
	await ask({ locale: 'ruRU' }, (f, s) => {
		assert.doesNotMatch(f.svg, /<text /);
		assert.match(s.data.metrics, /\[1046\]=/);
	});
});

test('an unknown --locale is a usage error naming the languages', async () => {
	const play = require('../tools/commands/play');
	const { result, out } = await quiet(() => play.run(['--locale', 'xxXX']));
	assert.equal(result, 2);
	assert.match(out, /unknown locale "xxXX": one of deDE, .*zhTW/);
});
