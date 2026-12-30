---
section: contributors
---
- `tools/ci-tests.sh` passes the base-rerun custom reporter as a `file://` URL so Node accepts it on Windows and paths with `#` in the folder name resolve on Linux.