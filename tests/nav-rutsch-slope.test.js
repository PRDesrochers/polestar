'use strict';

const { test } = require('node:test');
const { runAddon } = require('./helpers/lua');

test('format 6 slides price only the descent and block steep Hardcore routes', () => {
	runAddon({ script: `
local ns = {}
for _, name in ipairs({"TileStore", "Scratch", "Spatial", "LocalAStar"}) do
	assert(loadfile("addon/Polestar_Nav/Nav3D/" .. name .. ".lua"))("Polestar_Nav", ns)
end
local v = 4/15
-- Three adjacent quads, ten voxels wide. Only the middle one slopes.
local function search(rise, style, hc, uphill, area, reverse, reach, width)
	width = width or 10
	local t = { key=1, np=3, tx=0, ty=0, wx0=0, wy0=0, zBase=0, bSide={}, hazards=false,
		offFwd=false, offRev=false, pa={0,3,0}, p={1,129+8*area,257}, v={}, c={} }
	for i=0,3 do
		local h = i < 2 and rise or 0
		for y=0,10,10 do
			t.v[#t.v+1] = y + (i*10 + (i >= 2 and width-10 or 0))*256 + h*65536
		end
	end
	for i=1,3 do
		local a = 2*i-1
		local n = i < 3 and i+1 or 0
		for _,c in ipairs({a,a+2+n*65536,a+3,a+1+(i-1)*65536}) do t.c[#t.c+1]=c end
	end
	local s, g, x, X, z, Z = 1,3,5*v,(15+width)*v,rise*v,0
	if uphill then s,g,x,X,z,Z = g,s,X,x,Z,z end
	local opts = {style=style,hardcore=hc}
	if reach then
		-- Start on the slide. A target radius must not allow climbing back up it.
		s,x,z = 2,20*v,0
		opts.reach = 6*v
	end
	if reverse then
		local targets = {{id=1,tileKey=t.key,poly=s,x=x,y=5*v,z=z}}
		local costs = ns.Nav3DLocal.DijkstraTargets({cuts={}},t,g,X,5*v,Z,targets,opts,true)
		return costs[1] and "ok" or "unreachable", costs[1]
	end
	local status,cost = ns.Nav3DLocal.Search({cuts={}},t,s,x,5*v,z,t,g,X,5*v,Z,opts)
	ns.Nav3DScratch.UnpinTiles(ns.Nav3DScratch.Acquire())
	return status,cost
end
for style,mult in pairs({fastest=1.15, balanced=1.4, roads=3.5, safest=3.5}) do
	local status,cost = search(16,style,false,false,3)
	assert(status=="ok",status)
	local flat = style=="fastest" and 1 or style=="safest" and 1.32 or 1.1
	assert(math.abs(cost-v*(10*flat+math.sqrt(356)*mult))<1e-5,style.." cost "..cost)
	assert(search(16,style,false,true,3)=="unreachable")
	assert(search(16,style,false,true,3,false,true)=="unreachable")
	assert(search(16,style,false,false,3,true)=="ok")
	assert(search(16,style,false,true,3,true)=="unreachable")
	assert(search(16,style,true,false,3)=="ok")
	assert(search(20,style,true,false,3)=="unreachable")
	-- A 20-yard continuous descent, including reverse target pricing.
	assert(search(75,style,true,false,3,false,false,50)=="ok")
	assert(search(75,style,true,false,3,true,false,50)=="ok")
	assert(search(75,style,false,true,3,false,false,50)=="unreachable")
	assert(search(20,style,true,true,0)=="ok")
	assert(search(4,style,false,true,3)=="ok")
	assert(search(5,style,false,true,3)=="unreachable")
end
` });
});

test("the packed descent from Nijel's Point stays one-way and Hardcore takes the long way", () => {
	runAddon({
		stubs: ['stub_world.lua', 'stub_encoding.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Nav/Nav.xml'] }, 'Polestar_Nav', 'Polestar_Nav_Kalimdor'],
		script: `
			local P = Polestar_NavEngine
			Polestar.Nav.Path, P.budget = P, math.huge
			-- Flight point 37 and a spawn of creature 4696 below it.
			local top = { x=139.2, y=1325.8, z=194.1, strictZ=true }
			local foot = { x=10.6, y=1422.8, z=93.2, strictZ=true }
			local function walk(a, b, hardcore)
				local path = assert(P.FindSync(1, a, b, {style="fastest", profile="Alliance", hardcore=hardcore}))
				local d = 0
				for i=2,#path do
					local p, q = path[i-1], path[i]
					d = d + math.sqrt((p.x-q.x)^2 + (p.y-q.y)^2)
				end
				return d
			end
			assert(walk(top, foot) < 250, "missing downhill shortcut")
			assert(walk(foot, top) > 400, "climbed back up the slide")
			assert(walk(top, foot, true) > 400, "Hardcore used the steep shortcut")
		`,
	});
});

test('the packed Stoutlager Inn stairs reach both floors', () => {
	runAddon({
		stubs: ['stub_world.lua', 'stub_encoding.lua'],
		addons: [{ name: 'Polestar', files: ['Core/Init.lua', 'Core/Compat.lua', 'Nav/Nav.xml'] }, 'Polestar_Nav', 'Polestar_Nav_EK'],
		script: `
			local P = Polestar_NavEngine
			Polestar.Nav.Path, P.budget = P, math.huge
			local floor = { x=-5382.49, y=-2951.29, z=322.74, strictZ=true }
			local loft = { x=-5388.80, y=-2949.78, z=330.98, strictZ=true }
			local function stairs(a, b)
				local path, cost = P.FindSync(0, a, b, {style="fastest", profile="Alliance"})
				assert(path and cost < 25, "missing stairs")
				assert(math.abs(path[1].z-a.z) < 1 and math.abs(path[#path].z-b.z) < 1, "wrong floor")
			end
			stairs(floor, loft)
			stairs(loft, floor)
		`,
	});
});
