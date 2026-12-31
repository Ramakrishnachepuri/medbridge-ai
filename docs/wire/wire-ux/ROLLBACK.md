# saas-wire-ux: rollback

Nothing on this branch is in production. It changes no database schema (no migration), no production environment value, and nothing under `frontend/src/app` (identical to `2559d13`). Every user-visible change is behind a flag that is off in production or drawn only when an existing feature is served.

## Switch off without a deploy (once merged)

| Change | Req | How to turn it off |
|---|---|---|
| Next-step line under every tab | 8.6 | `SAAS_FLAG_NEXT_STEPS=off` (already pinned off in `render.production.yaml`); `GET /auth/options` then serves `next_steps: false` and no line is drawn |
| Which Doctor card on saved reports | 5.7 | `which_doctor` flag off (existing P5.2 flag); the card is drawn only when `/auth/options` says `which_doctor` |
| Page reorder in My Health Records | 1.5 | `SAAS_FLAG_RECORDS_LIBRARY` off (existing P5.L flag) hides the library and its pages sheet |
| Doctor's shared files list | 2.13 | the same `SAAS_FLAG_RECORDS_LIBRARY`; the section is drawn only when `/auth/options` serves the library |
| Review-jobs anchor key and kept anchor | 10.16 | remove the secret `REVIEW_AUDIT_ANCHOR_KEY` (the anchor file is a path on the runner, `SAAS_AUDIT_ANCHOR_FILE`); `audit_anchor` is then reported unavailable, not failed. Setting the variable `REVIEW_JOB_SCHEDULER` to anything but `on` stops the scheduled jobs (docs/handover/REVIEW-JOBS-SETUP.md) |
| axe suite | 11.14 | test-only; nothing to switch |

## Revert in git (no force-push)

Each step is its own commit, so a single step can be reverted with `git revert <sha>` on top of the branch (or on `saas-int` after the merge), newest first when reverting several:

| Step | Commits (newest first) |
|---|---|
| 11.14 axe suite | `4c725ae` |
| 10.16 | `3b943e7` |
| 8.1 | `f702eda` |
| 8.6 | `b2ea51a`, `7af93ac`, `c165f8e` |
| 5.7 | `a1892ef`, `c1c6b72` |
| 6.9 | `0131d1c` |
| 2.13 | `f535aea` (and the 2.13 tests in `0131d1c`) |
| 1.5 | `580cbeb` |

The merge commits of `saas-int` into this branch (`06b20cc` and any later one) are not reverted on their own; reverting the branch merge on `saas-int` (`git revert -m 1 <merge sha>`) removes the whole branch in one commit.

Last known good point before this branch: `saas-int` `f8dcd83`.
