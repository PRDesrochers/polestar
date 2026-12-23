'use strict';
// The client in another language, for the playground (tools/play/session.js,
// `play --locale`) and the studio (tools/studio/studio.js): the Lua that
// makes the test client one, and the preview's faces measured as the client
// measures that language.

const fs = require('node:fs');
const { tocFiles } = require('../../tests/helpers/lua');
const { LOCALES } = require('../lib/i18n/locales');
const { clientLocaleLua } = require('../preview/fit');

const q = (s) => JSON.stringify(String(s));

// The preview's faces have no CJK or Hangul: those measure 1em (tools/preview/fit.js).
const wide = (cp) => (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xa960 && cp <= 0xa97f) || (cp >= 0xac00 && cp <= 0xd7ff) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6);
const WIDE_LUA = `local function wide(cp)
	return (cp >= 0x1100 and cp <= 0x11ff) or (cp >= 0x2e80 and cp <= 0xa4cf) or (cp >= 0xa960 and cp <= 0xa97f) or (cp >= 0xac00 and cp <= 0xd7ff)
		or (cp >= 0xf900 and cp <= 0xfaff) or (cp >= 0xfe30 and cp <= 0xfe4f) or (cp >= 0xff00 and cp <= 0xff60) or (cp >= 0xffe0 and cp <= 0xffe6)
end`;

const folderOf = (locale) => `Polestar_${locale}`;

// Lua run after the client stubs and before the addons and the preview stub:
// GetLocale answers the locale and its language folder (addon/Polestar_<locale>:
// the interface strings, the game's names and the guide texts) loads when
// Polestar asks for it, as the client loads it; string.format takes positional
// arguments (%1$s) as the client's does. CJK and Hangul measure 1em (what the
// addon sizes by) from the moment the preview stub loads. A language no game
// client has (Turkish) is an English client with the Language setting on it.
function localeLua(locale) {
	const folder = folderOf(locale);
	const chosen = LOCALES[locale] && LOCALES[locale].client === false;
	return `${clientLocaleLua(chosen ? 'enUS' : locale)}
${chosen ? `PolestarLanguage, PolestarLanguageEarly = ${q(locale)}, ${q(locale)}\n` : ''}stub.packs[${q(folder)}] = { ${tocFiles(folder).map(q).join(', ')} }
do
${WIDE_LUA}
local load = dofile
function dofile(file, ...)
	local out = { load(file, ...) }
	if type(file) == "string" and file:match("tools[/\\\\]preview[/\\\\]stub%.lua$") then
		local base = preview.width
		function preview.width(font, size, s)
			local w, m = base(font, size, s), preview.metrics[font]
			for ch in tostring(s):gmatch("[\\224-\\239][\\128-\\191][\\128-\\191]") do
				local a, b, c = ch:byte(1, 3)
				local cp = (a % 16) * 4096 + (b % 64) * 64 + (c % 64)
				if wide(cp) and not m.adv[cp] then w = w + (1 - m.fallback) * size end
			end
			return w
		end
	end
	return unpack(out)
end
end
`;
}

// The faces as the client sets a language's text: CJK and Hangul 1em where a
// face lacks them (tools/preview/fit.js fontsFor).
function wideFonts(fonts) {
	const cache = new Map();
	return new Proxy({}, {
		get(_, k) {
			if (!cache.has(k)) {
				const f = fonts[k];
				cache.set(k, Object.create(f, { advanceEm: { value: (c) => (wide(c) && !f.glyphId(c) ? 1 : f.advanceEm(c)) } }));
			}
			return cache.get(k);
		},
		has(_, k) { return k in fonts; },
	});
}

// The characters a language's folder uses past the Latin ones the playground measures already.
function localeCodepoints(locale) {
	const cps = new Set();
	for (const f of tocFiles(folderOf(locale))) for (const ch of fs.readFileSync(f, 'utf8')) cps.add(ch.codePointAt(0));
	return [...cps].filter((c) => c >= 0x180);
}

module.exports = { localeLua, wideFonts, localeCodepoints };
