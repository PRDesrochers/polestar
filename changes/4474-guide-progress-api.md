---
section: contributors
---
- Other addons can call `Polestar.API.GetProgressSnapshot()` to read the
  live step, its goals and up to three upcoming steps, even with the guide
  window closed. Each call returns an independent copy and identifies any
  other step the player is viewing (#4474, #4527, thanks miltIAzen).
