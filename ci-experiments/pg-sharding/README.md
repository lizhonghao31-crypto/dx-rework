# Isolated study of hosted PostgreSQL sharding

This is a run-once experiment, not a release gate. Only the creation push of
`experiment/pg-sharding-20261203` executes work. No merge PR, dispatch on the
default branch, repository secret, live database, deployment, or gate request is
used. The normal unfiltered Actions `create` event can show a skipped CI record;
the existing workflow guards prevent runner allocation on this ref.

- Workflow commit parent: `609ba6f19304f3a89160253e12206ac0a8577b00`.
- Unmodified tested application: #1159 Head `cd6e4e9e69600e6bbbc2c1a7d446908f4dce0e78`;
  original exact base `7392ccbc78612b2e7c7110c11d1fc349f851f32d`.
- In the shared PG experiment job, call the sample's original risk mapper on
  that direct diff and then its original `fullGatePostgresPlan`. Compare the
  mapped set to the original [Full receipt](https://github.com/lizhonghao31-crypto/dx-rework/actions/runs/46768442177/job/143091203872).
- Historical per-file weights are console durations from [the PG job](https://github.com/lizhonghao31-crypto/dx-rework/actions/runs/46768442177/job/143077375470),
  not measurements from this experiment. Partition uses estimated per-config
  lanes (ordinary/immediate serial, long correctness two workers), without
  changing workers, timeouts, assertions, or suite/config membership. The
  original single-runner lane is unhooked. Each shard uses a loader only at the
  native scheduler/Chromium-selection imports, validating the complete native
  plan first, then giving the unchanged executor its disjoint exact subset.
- All five use ubuntu-24.04, sample's pinned Node/npm, matching image
  revision and PG image identity. All execute the official isolated role/DB
  harness, base seed, real Head migration check, owned resource smoke and cleanup.
  There is no PG template, snapshot, cold or warm cache trial in phase 1.
- All lanes consume one checked common application build. A build/runtime
  mismatch or incomplete evidence fails the experiment, and does not change the
  budget or runner count by retrying it automatically. Non-DB and the formal
  affected-entry or final verification are not run. Experimental aggregate
  compares all observed suite paths, original configs, assertion names (with
  multiplicity), assertion status and cleanup.
- Report PG segment and whole **experiment** elapsed separately. Derive
  group queue skew from prepare completion to each lane's start, wall time
  from its earliest PG-start step through its latest PG-stop step, and
  cumulative runner time from the sum of actual PG-job durations (plus
  shared preparation if attributing a complete measured group). No claim
  about complete CI or hitting 15 minutes. No estimate is represented as
  a measured result.
- Known Quick comparison reference [#1120 Final Quick](https://github.com/lizhonghao31-crypto/dx-rework/actions/runs/45874383996/job/140098699263)
  did not require PostgreSQL. This does not categorize all front-end changes.
