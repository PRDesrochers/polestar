---
section: contributors
---
- Tests: turn LuaJIT compilation off before measuring the group quests list heap delta in `tests/group-quests-memory.test.js` so compiled traces do not skew `collectgarbage("count")` under LuaJIT 2.1 (#7236).
