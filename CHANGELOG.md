# Changelog

## v1.1.0 (2026-12-11)
- Web app moved to its own domain: https://medbridge.rsprsai.com/ (GitHub Pages custom domain, served from the site root).
  Build base path `/medbridge-ai/` -> `/` (`frontend/vite.config.ts`, `.github/workflows/pages.yml`); test configs follow the new path.
- API CORS default and `render.yaml`: `ALLOWED_ORIGINS` = `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io` (old origin kept).
- Docs and README point to the new address.
- Version strings: backend `1.1.0` (health reports `1.1.0-v1`), frontend package `1.1.0`.
- Note: data saved in the browser (IndexedDB/localStorage) on the old github.io address does not carry over to the new domain; export it on the old site and import it on the new one if needed.

## v1.0.1 (2026-12-10)
- Ask page: removed redundant outer border around the question area; no functional changes.
- Version strings: backend `1.0.1` (health reports `1.0.1-v1`), frontend package `1.0.1`.

## v1.0.0 (2026-12-10)
- First tagged release (commit e31710298d01), deployed on Render (API) and GitHub Pages (web app).
