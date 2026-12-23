'use strict';
// Free mode's wish list pick-ups (free.wishlist; Polestar_FreeMode/Wish.lua, Polestar_FreeMode/Free.lua's pickupRow): a quest
// that rewards an item on the player's Forever Leveling BiS wish list is a "Pick up" stop at its giver while the
// character can take it; once in the log it is a held quest whose step names the item. The wish lists come from
// Forever Leveling BiS's public API (version 6: GetWishLists, GetWishList, OnWishListChanged, GetSources), faked here
// as the addon gives it (FLB_TEST below).
// The Codex is tests/fixtures/codex/free-mode.json with four test items added here, each the reward of one of its
// quests: Merrow's Errand (7101, takeable at level 20), Too Soon (7107, from level 28), After the Errand (7108,
// after a quest not done) and Gnoll Trouble (7001, done).

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runAddon } = require('./helpers/lua');
const { writeCodexPack } = require('./helpers/codex');

const packs = [];
after(() => { for (const p of packs) p.cleanup(); });

const ITEMS = { 8101: 7101, 8102: 7107, 8103: 7108, 8104: 7001 };

const luaItems = (ids) => `{ ${ids.map((id) => `{ id = ${id} }`).join(', ')} }`;

// Forever Leveling BiS's API as version 6 gives it. `lists`: each list's item ids, the first one open; `sources`:
// { itemID: [questID, ...] } GetSources answers with; `wishList`: false leaves out GetWishLists (GetWishList alone);
// `api`: false, no API at all (Forever Leveling BiS missing or older). FLB_TEST.star(id) / unstar(id) change the
// first list and fire OnWishListChanged, as the addon does when a star is clicked or the item is got.
function flb({ lists = [Object.keys(ITEMS)], sources = {}, wishLists = true, api = true } = {}) {
	if (!api) return '';
	return `FLB_TEST = { listeners = {}, lists = { ${lists.map((ids, i) => `{ name = "List ${i + 1}", open = ${i === 0}, account = false, items = ${luaItems(ids)} }`).join(', ')} } }
function FLB_TEST.changed() for _, f in ipairs(FLB_TEST.listeners) do f() end end
function FLB_TEST.unstar(id)
	for _, l in ipairs(FLB_TEST.lists) do for i = #l.items, 1, -1 do if l.items[i].id == id then table.remove(l.items, i) end end end
	FLB_TEST.changed()
end
function FLB_TEST.star(id) table.insert(FLB_TEST.lists[1].items, { id = id }) FLB_TEST.changed() end
local sources = { ${Object.entries(sources).map(([id, qs]) => `[${id}] = { ${qs.map((q) => `{ type = "quest", id = ${q} }`).join(', ')} }`).join(', ')} }
ForeverLevelingBiS_API = { version = 6,
	GetWishLists = ${wishLists ? 'function() return FLB_TEST.lists end' : 'nil'},
	GetWishList = function() return FLB_TEST.lists[1].items end,
	OnWishListChanged = function(f) table.insert(FLB_TEST.listeners, f) end,
	GetSources = function(id) return sources[id] end }`;
}

// `items`: more test items ({ itemID: questID }); `patch(codex)`: changes to the fixture before it is packed.
function run(script, { wishes = flb(), items = {}, patch, ui = false } = {}) {
	const codex = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'codex', 'free-mode.json'), 'utf8'));
	if (patch) patch(codex);
	for (const [id, quest] of Object.entries({ ...ITEMS, ...items })) {
		codex.items[id] = { id: Number(id), name: `Wish Item ${id}`, quality: 2, kind: 'item', spell: null, reqLevel: null,
			sources: quest ? [{ type: 'quest', quest }] : [] };
	}
	const pack = writeCodexPack(codex);
	packs.push(pack);
	const maps = Object.entries(codex.frames)
		.map(([id, f]) => `w.addMap(${id}, { name = ${JSON.stringify(codex.zones[id].name)}, c = ${f.c}, left = ${f.left}, right = ${f.right}, top = ${f.top}, bottom = ${f.bottom} })`)
		.join('\n');
	return runAddon({
		stubs: ['stub_world.lua'],
		before: `${pack.stubLua}
local w = stub.world
${maps}
w.level, w.race, w.raceName, w.faction = 20, "Human", "Human", "Alliance"
w.class, w.className = "WARRIOR", "Warrior"
w.moveTo(9001, 10, 90)
w.complete({ 7001, 7002, 7003, 7004, 7005, 7106, 7110 })
${wishes}`,
		addons: ui ? ['Polestar'] : [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Lookup/Lookup.xml'] }],
		login: true,
		script: `local E, F, w = Polestar.Engine, Polestar.Free, stub.world
-- The route as one line per row: quest, "pickup" or "held", the step's title, its first goal's kind, its note.
local function route()
	local out = {}
	for _, r in ipairs(F.Route() or {}) do
		local g = r.step and r.step.goals and r.step.goals[1]
		out[#out + 1] = table.concat({ tostring(r.quest), r.pickup and "pickup" or "held", r.step and r.step.title or "",
			g and g.t or "", r.step and r.step.note or "" }, "|")
	end
	return table.concat(out, "\\n")
end
${script}`,
	}).emitted;
}

const START = `Polestar.Set("free.wishlist", true) assert(F.Start()) stub.advance(2)`;
const pickupLine = '7101|pickup|Pick up: Merrow\'s Errand|accept|For your wish list: Wish Item 8101';
// An item in the Codex with no source at all.
const sourceless = (c) => {
	c.items['8107'] = { id: 8107, name: 'Wish Item 8107', quality: 2, kind: 'item', spell: null, reqLevel: null, sources: [] };
};

test('off by default: no pick-ups', () => {
	const [o] = run(`assert(F.Start()) stub.advance(2) emit({ route = route() })`);
	assert.equal(o.route, '');
});

test('a wished quest reward the character can take is a pick-up at its giver; too high, blocked or done are not', () => {
	const [o] = run(`${START} emit({ route = route() })`);
	assert.equal(o.route, pickupLine);
});

test('an item the character has already is no pick-up', () => {
	const [o] = run(`w.addItem(8101, 1) ${START} emit({ route = route() })`);
	assert.equal(o.route, '');
});

test('once accepted, the quest is a held one whose step names the wished item', () => {
	const [o] = run(`Polestar.Set("free.wishlist", true)
w.accept(7101, { { text = "Errand: 0/1", required = 1 } }, "Merrow's Errand")
stub.advance(1)
assert(F.Start()) stub.advance(2) emit({ route = route() })`);
	const [line] = o.route.split('\n');
	assert.match(line, /^7101\|held\|/);
	assert.doesNotMatch(line, /\|accept\|/);
	assert.match(line, /For your wish list: Wish Item 8101$/);
});

test('every list the character sees is read (GetWishLists), not only the open one', () => {
	const [o] = run(`${START} emit({ route = route() })`, { wishes: flb({ lists: [[8102], [8101]] }) });
	assert.equal(o.route, pickupLine);
});

test('with GetWishList alone (no GetWishLists), the open list is read', () => {
	const [o] = run(`${START} emit({ route = route() })`, { wishes: flb({ lists: [[8101]], wishLists: false }) });
	assert.equal(o.route, pickupLine);
});

test('without the wish list API (Forever Leveling BiS missing or older), nothing is wished, its saved variables unread', () => {
	// Before 1.16.1 the lists were only in its saved variables: Polestar reads none of them.
	const saved = `ForeverLevelingBiSChar = { key = "Tester-Realm" }
ForeverLevelingBiSDB = { chars = { ["Tester-Realm"] = { wish = { { id = 8101 } } } } }`;
	const [o] = run(`${START} emit({ route = route(), available = Polestar.FreeWish ~= nil })`,
		{ wishes: `${saved}\n${flb({ api: false })}` });
	assert.deepEqual(o, { route: '', available: false });
});

test('a wish list change (OnWishListChanged) reaches Free mode at once, with no quest event after it', () => {
	const [o] = run(`${START}
local before = route()
FLB_TEST.unstar(8101) stub.advance(1)
local removed = route()
FLB_TEST.star(8101) stub.advance(1)
emit({ before = before, removed = removed, added = route() })`);
	assert.equal(o.before, pickupLine);
	assert.equal(o.removed, '', 'unstarred (or got: the addon takes it off its list): its pick-up goes');
	assert.equal(o.added, pickupLine, 'starred again: its pick-up comes back');
});

test('one prerequisite names the reward quest and only shows the item once', () => {
	const patch = (c) => { c.quests['7102'].pre = [7101]; };
	const [o] = run(`${START} emit({ line = route() })`,
		{ patch, items: { 8105: 7102 }, wishes: flb({ lists: [[8105], [8105]] }) });
	assert.equal(o.line, "7101|pickup|Pick up: Merrow's Errand|accept|For your wish list: Wish Item 8105, from Oake's Fields");
});

test('bag and bank ownership remove a pick-up even before a star changes', () => {
	const [o] = run(`${START}
w.addItem(8101, 1) stub.advance(1)
local bag = route()
w.bank[8101] = 1
w.removeItem(8101) stub.advance(1)
local bank = route()
w.bank[8101] = nil
stub.fire("BAG_UPDATE_DELAYED") stub.advance(1)
emit({ bag = bag, bank = bank, back = route() })`);
	assert.deepEqual(o, { bag: '', bank: '', back: pickupLine });
});

test('removing a star clears stale pins and exclusions without a log event', () => {
	const [o] = run(`${START}
F.Pin(7101, true)
FLB_TEST.unstar(8101) stub.advance(1)
local pinned = F.Pinned()
FLB_TEST.star(8101) stub.advance(1)
F.LeaveOut(7101, true)
FLB_TEST.unstar(8101) stub.advance(1)
emit({ pinned = pinned or false, left = #F.LeftOut() })`);
	assert.deepEqual(o, { pinned: false, left: 0 });
});

test('a shared prerequisite names both items without attributing them to the same quest', () => {
	// Oake's Fields (7102) and After the Errand (7108) both come after Merrow's Errand (7101): one pick-up, at 7101,
	// for both items in a stable order.
	const patch = (c) => { c.quests['7102'].pre = [7101]; c.quests['7108'].pre = [7101]; };
	const [o] = run(`${START}
local first = route()
F.Plan(true) stub.advance(2)
emit({ first = first, again = route() })`, { patch, items: { 8105: 7102, 8106: 7108 }, wishes: flb({ lists: [[8106, 8105]] }) });
	const line = '7101|pickup|Pick up: Merrow\'s Errand|accept|For your wish list: Wish Item 8105, Wish Item 8106';
	assert.equal(o.first, line);
	assert.equal(o.again, line, 'the same note on the next plan');
});

test('a pick-up can be left out and brought back without a quest log event', () => {
	const [o] = run(`${START}
stub.fire("QUEST_LOG_UPDATE") stub.advance(1)
F.LeaveOut(7101, true) stub.advance(1)
local hidden = route()
F.BringBack() stub.advance(1)
emit({ hidden = hidden, back = route() })`);
	assert.deepEqual(o, { hidden: '', back: pickupLine });
});

test('unavailable reward chains never send a player to an unrelated prerequisite', () => {
	for (const block of [
		'r.classes = 128', 'r.unseen = true',
		'r.activePre = { 7103 }; r.pre = {}', 'r.acceptRep = { faction = 72, standing = 6 }; r.pre = {}',
	]) {
		const [o] = run(`local C = Polestar.Codex
local quest = C.Quest
C.Quest = function(id)
	local r = quest(id)
	if r and id == 7108 then
		r.pre = { 7101 }
		${block}
	end
	return r
end
${START} emit({ route = route() })`, { wishes: flb({ lists: [[8103]] }) });
		assert.equal(o.route, '', JSON.stringify(block));
	}
});

test('a pick-up left out is listed with the quests left out, and comes back on its own', () => {
	const [o] = run(`${START}
F.LeaveOut(7101, true) stub.advance(1)
local listed
for _, q in ipairs(F.Quests()) do
	if q.quest == 7101 then listed = (q.out and "out" or "in") .. "|" .. (q.pickup and "pickup" or "held") .. "|" .. q.title end
end
F.LeaveOut(7101, false) stub.advance(1)
emit({ listed = listed or "", back = route() })`);
	assert.equal(o.listed, 'out|pickup|Merrow\'s Errand');
	assert.equal(o.back, pickupLine);
});

test('a pick-up left out stays out across plans while it is not in the log', () => {
	const [o] = run(`${START}
F.LeaveOut(7101, true)
-- A quest-log change: the plan after it forgets what left the log.
w.accept(7121, { { text = "Incursion: 0/1", required = 1 } }, "Incursion Mission 1")
stub.advance(2)
emit({ out = table.concat(F.LeftOut(), ","), pickups = (route():find("pickup", 1, true)) and true or false })`);
	assert.equal(o.out, '7101');
	assert.equal(o.pickups, false);
});

test('an item the Codex gives no quest for takes its quest from the API\'s GetSources; the Codex\'s stands over it', () => {
	// Item 8107: in the Codex with no source; GetSources says Merrow's Errand. Item 8101: the Codex's Merrow's Errand,
	// whatever GetSources says (Pell's Watch).
	const sources = { 8107: [7101], 8101: [7103] };
	const script = `${START} emit({ route = route() })`;
	const [fromApi] = run(script, { patch: sourceless, wishes: flb({ lists: [[8107]], sources }) });
	const [fromCodex] = run(script, { patch: sourceless, wishes: flb({ lists: [[8101]], sources }) });
	assert.equal(fromApi.route, '7101|pickup|Pick up: Merrow\'s Errand|accept|For your wish list: Wish Item 8107');
	assert.equal(fromCodex.route, pickupLine, 'the Codex\'s quest, not the API\'s');
});

test('an item neither the Codex nor GetSources gives a quest for is no pick-up', () => {
	const [o] = run(`${START} emit({ route = route() })`, { patch: sourceless, wishes: flb({ lists: [[8107]] }) });
	assert.equal(o.route, '');
});

test('a quest whose giver asks a reputation the character lacks waits, and comes once it is reached', () => {
	// Merrow's Errand asks Friendly (5) with Stormwind (72).
	const patch = (c) => { c.quests['7101'].repFaction = 72; c.quests['7101'].repStanding = 5; };
	const [o] = run(`${START}
local short = route()
w.setRep(72, "Stormwind", 5, 0)
F.Plan(true) stub.advance(2)
emit({ short = short, reached = route() })`, { patch });
	assert.equal(o.short, '', 'neutral: no pick-up');
	assert.equal(o.reached, pickupLine, 'friendly: its pick-up');
});

test('a reward quest closed for good by another quest taken or done is no pick-up', () => {
	// The test pack has no closedBy field (only the data build writes it): the Codex's record of Merrow's Errand is
	// given one here, Pell's Watch (7103), as the data build's would read.
	const [o] = run(`local C = Polestar.Codex
local quest = C.Quest
C.Quest = function(id) local r = quest(id) if r and id == 7101 then r.closedBy = { 7103 } end return r end
${START}
local open = route()
w.complete({ 7103 })
F.Plan(true) stub.advance(2)
emit({ open = open, closed = route() })`);
	assert.equal(o.open, pickupLine, 'Pell\'s Watch not done: Merrow\'s Errand is still offered');
	assert.equal(o.closed, '', 'Pell\'s Watch done: Merrow\'s Errand is closed for good');
});

test('the page lists pick-ups but both counts only include quests in the log', () => {
	const [o] = run(`w.accept(7121, {}, "Incursion Mission 1")
${START}
Polestar.UI.ShowFreeMode("quests")
stub.advance(0.3)
local page = F.Page
local shown = page.Shown()
emit({ nav = page.Nav()[2].count, heading = shown.count, rows = #shown })`, { ui: true });
	assert.deepEqual(o, { nav: 1, heading: 1, rows: 2 });
});

test('missing methods after a successful read clear the old suggestion', () => {
	const [o] = run(`${START}
local initial = route()
ForeverLevelingBiS_API.GetWishLists = nil
ForeverLevelingBiS_API.GetWishList = nil
F.Plan(true) stub.advance(1)
emit({ initial = initial, now = route() })`);
	assert.deepEqual(o, { initial: pickupLine, now: '' });
});

test('login and disabled Free mode never read or subscribe to wish lists', () => {
	const [o] = run(`local loaded = C_AddOns.IsAddOnLoaded("Polestar_FreeMode")
local atLogin = Polestar.FreeWish ~= nil
for source, addon in pairs(stub.addonSources) do
	assert(addon ~= "Polestar_FreeMode" and not source:find("/Wish.lua", 1, true), source)
end
assert(F.Start()) stub.advance(2)
emit({ loaded = loaded, atLogin = atLogin, listeners = #FLB_TEST.listeners, reads = reads })`,
		{ wishes: `${flb()}
reads = 0
ForeverLevelingBiS_API.GetWishLists = function() reads = reads + 1 return {} end` });
	assert.deepEqual(o, { loaded: false, atLogin: false, listeners: 0, reads: 0 });
});

test('old, throwing and malformed APIs leave the regular route intact', () => {
	for (const change of [
		'version = 5',
		'GetWishLists = false, GetWishList = false',
		'GetWishLists = function() error("unavailable") end',
		'GetWishLists = function() return { false, {}, { items = { {}, { id = 0/0 }, { id = 1/0 }, { id = 8101.5 } } } } end',
		'GetWishLists = function() return { setmetatable({}, { __index = function() error("changed") end }) } end',
		'GetSources = function() error("unavailable") end',
		'GetSources = function() return { false, { type = "quest", id = 7101.5 } } end',
	]) {
		const [o] = run(`w.accept(7121, {}, "Incursion Mission 1")
${START} emit({ route = route() })`, { wishes: `${flb({ lists: [[8107]], sources: { 8107: [7101] } })}
for k,v in pairs({ ${change} }) do ForeverLevelingBiS_API[k] = v end` });
		assert.match(o.route, /^7121\|held\|/, change);
		assert.doesNotMatch(o.route, /pickup/, change);
	}
});

test('a failed subscription can recover without registering twice', () => {
	const [o] = run(`local api = ForeverLevelingBiS_API
local listen = api.OnWishListChanged
api.OnWishListChanged = function() error("not ready") end
${START}
api.OnWishListChanged = listen
F.Plan(true) F.Plan(true) stub.advance(1)
FLB_TEST.unstar(8101) stub.advance(1)
emit({ listeners = #FLB_TEST.listeners, route = route() })`);
	assert.deepEqual(o, { listeners: 1, route: '' });
});

test('the wish list leaves the automatic reward and guide pick unchanged', () => {
	const [o] = runAddon({
		stubs: ['stub_qol.lua'], before: flb({ lists: [[8101]] }),
		addons: [{ name: 'Polestar', files: ['Core/Core.xml', 'Theme/Theme.xml', 'Gear/Gear.xml', 'QoL/QoL.xml', 'Lookup/Lookup.xml'] }],
		login: true,
		script: `local q, G = stub.qol, Polestar.Gear
Polestar.Set("free.wishlist", true)
Polestar.Set("qol.rewardAutoPick", true)
Polestar.Free.Load()
q.items[9001] = { name = "Cloak", price = 500 }
q.items[8101] = { name = "Wish Item", price = 10 }
q.choices = { { id = 9001 }, { id = 8101 } }
G.IsEnabled = function() return false end
q.questComplete()
stub.runTimers()
local taken = {}
for _, c in ipairs(q.calls) do if c[1] == "GetQuestReward" then taken[#taken + 1] = c[2] end end
Polestar.ItemDB = { Quest = function() return { choices = { 9001, 8101 } } end }
G.GetWeights = function() return {} end
G.RankChoices = function() return { { id = 9001, upgrade = true }, { id = 8101 } }, 1, nil, false, false end
emit({ taken = taken, guide = G.QuestPick(500).pick })`,
	}).emitted;
	assert.deepEqual(o, { taken: [1], guide: 1 });
});

test('only the route setting appears beside the gear integration when installed', () => {
	const ALL = ['Core/Core.xml', 'Theme/Theme.xml', 'Nav/Nav.xml', 'Quests/Quests.xml', 'Gear/Gear.xml', 'Maps/Maps.xml',
		'QoL/QoL.xml', 'Lookup/Lookup.xml', 'Dungeons/Dungeons.xml', 'UI/UI.xml', 'Rares/Rares.xml', 'Alts/Alts.xml'];
	for (const installed of [true, false]) {
		const [o] = runAddon({
			stubs: ['stub_world.lua', 'stub_ui.lua'],
			addons: [{ name: 'Polestar', files: ALL }],
			script: `stub.addonsLoaded.ForeverLevelingBiS = ${installed}
				Polestar.UI.LoadOptions()
				assert(Polestar.GetDefault("free.wishlist") == false)
				uistub.install()
				stub.login()
				Polestar.Set("free.wishlist", true)
				Polestar.UI.ShowOptions("questing")
				local O = Polestar.UI.Options
				O.Select("questing", Polestar.L["Rewards & gear"])
				local r = O.Controls("questing", Polestar.L["Rewards & gear"])
				local function at(w)
					if not w then return { shown = false } end
					local _, _, _, x = w:GetPoint(1)
					return { x = x, top = w.psTop, shown = w:IsShown() }
				end
				emit({ wish = at(r["free.wishlist"]), pick = at(r["free.wishlistReward"]), flb = at(r["gear.useFlbis"]) })`,
		}).emitted;
		assert.equal(o.wish.shown, installed);
		assert.equal(o.pick.shown, false);
		if (installed) {
			assert.equal(o.flb.top, o.wish.top);
			assert.ok(o.flb.x > o.wish.x);
		}
	}
});

test('the zone filter hides wish list stops outside the zone without forgetting pins or exclusions', () => {
	const [here, selected, missing, left, reset] = run(`${START}
F.Pin(7101, true)
F.SetZoneFilter("current")
stub.advance(1)
emit({ route(), F.Pinned() })
F.SetZoneFilter(9002)
stub.advance(1)
emit(route())
w.inInstance = true
F.SetZoneFilter("current")
stub.advance(1)
emit({ route(), F.Pinned() })
w.inInstance = false
F.LeaveOut(7101, true)
F.SetZoneFilter("all")
stub.advance(1)
emit({ route(), F.LeftOut() })
F.BringBack()
stub.advance(1)
emit(route())`);
	assert.deepEqual(here, ['', 7101]);
	assert.equal(selected, pickupLine);
	assert.deepEqual(missing, ['', 7101]);
	assert.deepEqual(left, ['', [7101]]);
	assert.equal(reset, pickupLine);
});

test('filtering by zone keeps the wish list note on a matching held quest', () => {
	const [here, selected] = run(`
w.accept(7101, { { text = "Errand: 0/1", required = 1 } }, "Merrow's Errand")
${START}
F.SetZoneFilter("current")
stub.advance(1)
emit(route())
F.SetZoneFilter(9002)
stub.advance(1)
emit(route())`);
	assert.equal(here, '');
	assert.match(selected, /^7101\|held\|.*For your wish list: Wish Item 8101$/);
});
