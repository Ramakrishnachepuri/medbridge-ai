# Dependency advisories (hardening pass, 13 December 2026)

Tools: `pip-audit 2.x` (PyPI + OSV) and `npm audit` (GitHub advisory database). $0, run locally.
Raw JSON is kept outside the repo (developer workspace); this file is the record.

## How to repeat

```
# Python: every package installed in the dev/test venv (transitive set of requirements-dev.txt,
# requirements-saas-dev.txt and backend/requirements-hosted-dev.txt)
pip-audit --path <venv>/lib/python3.12/site-packages
# Python: the pins in each requirements file (top level)
pip-audit -r requirements.txt --no-deps --disable-pip
pip-audit -r requirements-saas.txt --no-deps --disable-pip
# npm (frontend/)
npm audit            # all dependencies
npm audit --omit=dev # shipped dependencies only
```

## Result

| Set | Packages | Advisories | Status |
|---|---|---|---|
| npm, all (frontend) | full tree | 0 | clean |
| npm, production only | full tree | 0 | clean |
| SaaS API runtime (`requirements-saas.txt`) | 6 pins | 0 | clean |
| SaaS dev/test (`requirements-saas-dev.txt`) | 5 pins | 0 | clean |
| Hosted v1.1 API (`backend/requirements-hosted.txt`, `-dev`) | 13 pins | 0 | clean |
| Legacy v1 backend (`requirements.txt`) | 13 pins | 5 (chromadb) | **not fixable, see below** |
| Dev/test venv, transitive (148 packages) | 148 | chromadb 5, orjson 4, pip 7 | chromadb/orjson not fixable; pip is the venv's installer |

### Not fixable by upgrading (no patched release exists on PyPI on 13 Dec 2026)

| Package | Version (= latest on PyPI) | Advisories | Who needs it | Exposure in MedBridge |
|---|---|---|---|---|
| chromadb | 1.5.9 | PYSEC-2026-311 (GHSA-f4j7-r4q5-qw2c, pre-auth code injection), PYSEC-2026-3813 (GHSA-2wm9-hf6c-p5cr, cross-tenant collection access), PYSEC-2026-3814 (GHSA-36p7-vc44-83pf, code injection), PYSEC-2026-3815 (GHSA-xph7-9rjv-w5fr, RBAC provider ignores scope) | legacy v1 backend only (`requirements.txt`, local Docker mode) | Used in-process (`PersistentClient`) over a public synthetic corpus; no Chroma HTTP server is started, no auth provider, no tenants. Not in the hosted API, not in the SaaS API (`requirements-saas.txt`), not in any Render build. |
| orjson | 3.13.0 | PYSEC-2026-4403 (GHSA-8w9h-qcf8-jg86, key hash collision in loads), PYSEC-2026-4404 (GHSA-gxwc-9pfr-x84p, heap overflow in dumps), PYSEC-2026-4405 (GHSA-xx49-6mph-j9xm, use-after-free on released memoryview), PYSEC-2026-4406 (GHSA-x24x-6cph-g679, heap overflow closing nested arrays) | transitive: chromadb, langgraph-sdk, langsmith (legacy v1 backend) | MedBridge code never calls orjson. Not installed by the hosted or SaaS API requirement sets. |

Decision: keep the pins, record them here, re-check before any release that ships the legacy
backend. Removing them means replacing Chroma and LangGraph in the legacy v1 backend, which is
outside this pass and would change the frozen v1.1.0 behaviour. Owner decision recorded as open.

### Tooling only

`pip 25.0.1` inside the local dev venv has 7 advisories (fixed in 25.3 to 26.2). pip is the
installer, not a dependency of the app; CI uses the pip that `actions/setup-python` provides.
Upgrade the local venv with `python -m pip install -U pip` when convenient.

## ws advisories (30 December 2026, integration F7)

Two high advisories for `ws` were published on 30 Dec 2026 (21:10 and 21:17 UTC) and failed the CI
Security scan (npm audit gate) on every branch from that time (first seen: saas-wire-ux run #507):

| Advisory | Title | Affected | Fixed in |
|---|---|---|---|
| GHSA-rx28-c24h-x234 | Memory exhaustion DoS via retained backing buffers | ws >= 8.0.0, < 8.23.2 | 8.23.2 |
| GHSA-w7p6-25gg-jppr | DoS via uncaught TypeError when parsing WebSocket frames | ws >= 8.0.0, < 8.23.2 | 8.23.2 |

In MedBridge, `ws` is only a transitive dev dependency of `jsdom` (vitest test DOM); it is not in the
`--omit=dev` tree and never ships. A fixed release exists, so it is upgraded rather than waived:
`frontend/package-lock.json` resolves `ws` 8.23.1 -> 8.23.4 (current latest, inside jsdom's `^8.18.0`
range; `npm update ws --package-lock-only`, no other package changed). After the bump the npm gate
reports only the reviewed parse5 dev-only advisory and low/moderate minimatch items. No exception added.
