# AuraDigital Social Agent — Development Status

Last updated: 2026-12-29

## Architecture Overview
- **Monorepo**: npm workspaces (`server/` + `client/`)
- **Backend**: Node.js (ESM), Express, Mongoose/MongoDB, JWT (HttpOnly cookie + Bearer), double-submit CSRF, bcryptjs (cost 12), Helmet, express-rate-limit, Zod, Multer, node-cron, AES-256-GCM encryption
- **Frontend**: React 18, Vite, Tailwind CSS (Ivory/Beige/Champagne/Gold luxury editorial theme), React Router v6, Axios, Recharts, Lucide React, React Hook Form, multilingual i18n (FR default, EN, AR with RTL, TN)
- **AI**: Centralized Groq API service (`server/src/services/aiService.js`) with all 11 required functions, structured JSON + Zod validation, retries, token tracking, `BrandKnowledge` injection, and explicit `DEMO_MODE` fallback (`provider: "demo_template"`)
- **Instagram**: Official Meta Instagram Login OAuth (`graph.instagram.com`), HMAC-verified webhooks (`X-Hub-Signature-256`), 24-hour messaging window enforcement, publishing containers, insights, and mandatory Approval Center gating

## Phase Tracker

| Phase | Description | Status | Notes |
| --- | --- | --- | --- |
| Phase 1 | Project initialization, MERN architecture, DB connection & Auth | Completed | Monorepo, 13 Mongoose schemas, JWT/CSRF/RBAC, `.env.example`, `docker-compose.yml` |
| Phase 2 | Premium luxury SaaS dashboard & navigation | Completed | Ivory/Beige/Champagne/Gold theme, 11-item sidebar, FR/TN/AR/EN i18n, Recharts |
| Phase 3 | Prospect Hunter & CRM | Completed | Manual CRUD, CSV import/export (formula-safe), SSRF-safe public web research, scoring 0–100, 9-stage Kanban |
| Phase 4 | Groq AI integration & AI Brain | Completed | All 11 AI functions + MongoDB-grounded conversational assistant |
| Phase 5 | Content Studio & Editorial Calendar | Completed | 8 writing tools, media upload, editable drafts, daily/weekly/monthly calendar |
| Phase 6 | Approval Center | Completed | Mandatory `PENDING → APPROVED → EXECUTED` gate with owner/admin RBAC & audit log |
| Phase 7 | Instagram OAuth & official API integration | Completed | Official OAuth URL + callback + state CSRF + AES-256-GCM token storage + webhook handler |
| Phase 8 | Instagram Inbox & authorized messaging | Completed | Draft-first AI replies, FR/TN/AR/EN detection, 24h messaging window guard |
| Phase 9 | Publishing & Analytics | Completed | Official media container publishing, funnel, weekly/monthly reports, honest source tags, CSV export |
| Phase 10 | Automation, security, testing & deployment | Completed | Cron scheduler, hardening, 14/14 backend tests, 2/2 frontend tests, Vite build green, README & docs |

## Verification Summary
- **Backend tests** (`npm run test:server`): **56 / 56 passed** (`tests/api.test.js`: 24/24 + `tests/prospectDiscovery.test.js`: 11/11 + `tests/instagramSync.test.js`: 6/6 + `tests/mediaValidation.test.js`: 8/8 + `tests/carouselPublishing.test.js`: 7/7 — including single-image publish + real permalink fetch, 2-image and 3-image official Meta `CAROUSEL` publishing with `is_carousel_item: true` in exact order, `status_code=FINISHED` container polling, abort before container creation on inaccessible media, abort without publishing incomplete carousel on child `ERROR`/timeout, clean failure on parent `media_publish` error, human approval gate preservation, plus all prior media validation/storage/sync/eligibility/discovery/OAuth tests).
- **Frontend tests** (`npm run test:client`): **12 / 12 passed** (Vitest + React Testing Library, including mobile `BottomNav` 5-destination bar + pending badge, slide-over `Sidebar` drawer open/close, `CalendarPage` mobile list view, `ContentStudioPage` `NEEDS_MEDIA` warning, storage status banner, `Local` badge, retry/migrate buttons, preview modal & disabled submit, `InboxPage` sync button & Meta error banner, `ProspectHunterPage` CRM-only outreach & manual IG edit, `ApprovalsPage` archived legacy lock, `DashboardPage` `oauth_unified`, and `SettingsPage` OAuth UX).
- **Production build** (`npm run build`): **Succeeded** (`client/dist/` generated cleanly in 3.73s with route-level code splitting; main `index.js` reduced from `904.21 kB` to `324.40 kB` / `107.61 kB` gzip).
- **Mobile First Redesign completed**:
  - Updated exact brand tokens in `tailwind.config.js` / `index.css` (`#F8F5EF` ivory, `#E8DFD2` beige, `#D8C3A5` champagne, `#B99A62` gold, `#292722` charcoal, `#FFFFFF` white), `viewport-fit=cover`, safe-area padding (`pt-safe` / `pb-safe`), `100dvh`, `overflow-x: clip`, `44×44 px` touch targets, and `16px` mobile inputs to prevent iOS zoom.
  - Added fixed mobile `BottomNav.jsx` (5 priority destinations + pending approval badge), compact mobile `Topbar.jsx` (logo + menu + notifications sheet), and upgraded `Sidebar.jsx` drawer (user card + logout + language selector).
  - Converted `Modal` into mobile bottom-sheet drawers and lazy-loaded all 11 modules via `React.lazy` + `Suspense`.
  - Adapted all 11 modules + auth pages: mobile prospect cards & collapsible filters (`ProspectHunterPage`), mobile stage tabs & card list (`CrmPage`), full-screen thread messaging with Back button (`InboxPage`), mobile List view default + status filters (`CalendarPage`), lazy thumbnails & double-submit guard (`ContentStudioPage`), confirmation modal before approve/reject/execute (`ApprovalsPage`), compact responsive grids (`DashboardPage`, `CampaignsPage`, `AnalyticsPage`, `SettingsPage`, `AssistantPage`).
- **Instagram Carousel Publishing Fix completed**:
  - `server/src/services/instagramService.js`: replaced single-item `resolvedMedia[0]` publishing with official Meta multi-item Carousel flow (`is_carousel_item: true` per item in exact order → `waitForContainerReady()` polling `status_code=FINISHED` → parent container `media_type=CAROUSEL` with ordered `children` → `waitForContainerReady()` → `media_publish` → real `permalink` lookup via `GET /{publishedId}?fields=id,permalink`). Never publishes an incomplete carousel if any item fails.
  - `server/src/services/mediaValidationService.js`: enforces max 10 items per carousel/post (`CAROUSEL_TOO_MANY_ITEMS`).
  - `server/src/services/mediaStorageService.js`: updated Cloudinary signed uploads to use `asset_folder` for dynamic folder mode (`rhqqdpwi`, verified `HTTP 200 ok`).
  - `client/src/pages/ContentStudioPage.jsx`: added `↑`/`↓` reorder controls for carousel slides and clickable published Instagram permalink link.
- **Instagram Publishing Media Validation & `MEDIA_PUBLIC_URL_MISSING` Fix completed**:
  - `server/src/services/mediaValidationService.js`: validates media presence, HTTPS-only, non-private host (SSRF/DNS guard), live reachability (HEAD + ranged GET fallback), MIME/format (`image/jpeg`, `video/mp4`, `video/quicktime`), size limits, and JPEG SOF0 dimensions/ratios.
  - `server/src/services/mediaStorageService.js`: supports optional free-tier **Cloudinary** signed uploads (images & videos) and strict **HTTPS `PUBLIC_MEDIA_BASE_URL`** resolution while preserving every local `/uploads/...` file (`localPath` + `publicUrl` + `status`: `local` | `uploaded` | `public_https` | `error`).
  - `server/src/middleware/upload.js` & `server/src/app.js`: added MIME-extension match check, magic-bytes signature verification (rejects & deletes disguised files), `X-Content-Type-Options: nosniff`, and `dotfiles: 'deny'`.
  - New endpoints: `GET /api/content/media/storage-status`, `POST /api/content/:id/validate-media`, `POST /api/content/:id/media/:mediaIndex/retry-upload`, `POST /api/content/:id/media/migrate`, `POST /api/content/:id/retry`.
  - Scheduler (`scheduler.js`) moves incomplete/invalid due scheduled publications to `NEEDS_MEDIA` without calling Meta and preserves original caption/hashtags/schedule for retry.
- **Instagram Inbox Sync completed (Meta Conversations API)**:
  - Dedicated `server/src/services/instagramSyncService.js` implementing GET-only official Meta Conversations API sync, cursor pagination, incremental sync, attachment normalization, atomic `externalMessageId` partial-unique deduplication with live webhooks, and periodic catch-up job (`scheduler.js`, auto-skipped on hard Meta permission/settings blocks).
  - Updated `InboxPage.jsx` with **« Synchroniser Instagram »**, sync status summary, real/demo tabs, clickable Instagram profile links, attachment rendering, and actionable Meta error banners.
  - Live audit on `@aura_____digital` (`17841480063174121`, Facebook Page `973046425894336` `AuraDigital`, Graph API `v21.0`): `instagram_manage_messages` is granted, but Meta currently blocks `/{ig_id}/conversations?platform=instagram` with HTTP `403 / code 200` (`IG_EXTERNAL_MESSAGING_DISABLED`: external DM access disabled in the Instagram mobile app). `pages_read_engagement` / `pages_show_list` / `pages_messaging` are also not granted in `config_id`, and `/{ig_id}/subscribed_apps` currently returns `[]`.
- **Meta Messaging Eligibility & CRM Separation Fix completed**:
  - `Conversation` model now tracks `origin` (`meta_webhook` | `demo_seed` | `crm_legacy_invalid` | `manual_test`), `isMetaThreadVerified`, and `archived`; `messagingWindowOpen` returns `false` unless verified Meta webhook (or `demo_seed` in `DEMO_MODE`).
  - `Approval` model now tracks `archived`, `ineligibleReasonCode`, `retryDisabled`, and `executionResult.code`.
  - Centralized `getMessagingEligibility()` enforces verified webhook origin, valid Meta-scoped IGSID (rejects `ext_*`), genuine inbound message count > 0, and open 24h window both at approval creation and immediately before execution (zero HTTP calls sent to Meta when blocked).
  - Prospect Hunter outreach drafts now save strictly to CRM notes (`POST /api/prospects/:id/notes`) with copy-message and real Instagram profile link — never creates fake conversations or `instagram_message` approvals.
  - All 3 legacy failed Atlas records (`@alya_wedding_planner`, `@character_by_essiaznaidi`, `@characterweddingplanner.tn|lamarsa`) preserved for audit with `archived: true`, `retryDisabled: true`, `ineligibleReasonCode: 'NO_META_THREAD'`, and `executionResult.mode: 'blocked_legacy'`. Unrelated approvals and `@aura_____digital` untouched.
- **Phase 2 — Real Prospect Discovery completed**:
  - Independent optional free-tier connectors: `GEOAPIFY_API_KEY` + `SERPER_API_KEY` (zero keys exposed to frontend; missing keys clearly reported as unconfigured with zero fake results; TTL cache preserves credits).
  - Preview-before-import flow (`POST /api/prospects/discover` never auto-saves; `POST /api/prospects/discover/import` saves only selected candidates with `isDemo: false` and `verificationStatus: 'unverified'`).
  - Manual `flag_duplicate` detection (no auto-merge or auto-delete) matching `websiteDomain`, `instagramHandle`, `email`, normalized Tunisian `phone`, and `nameAndCity`.
  - Official website verification (`robots.txt`, SSRF guard, blocks IG/FB/Google/LinkedIn/TikTok) sets `website_verified` only with recorded `evidence[]` & `verifiedAt`.
  - 5-axis Groq AI qualification (`digitalPresence`, `presentationQuality`, `serviceFit`, `commercialPotential`, `contactCompleteness`) each 0–20 with justification & explicit `missingData`.
  - Upgraded `ProspectHunterPage.jsx` with Discovery panel, Real-only toggle, bulk select/analyze/delete, Edit modal, evidence trail, duplicate resolution, and 5-axis qualification breakdown.

## Production Readiness Artifacts
- `Dockerfile` & `.dockerignore`: Multi-stage Node 20 Alpine build compiling `client/dist/` and serving both API + SPA from Express on port 5000 (`HEALTHCHECK` on `/api/health`, non-root `node` user).
- `.env.production.example`: Complete production configuration template.
- `server/src/app.js`: Serves `client/dist/` SPA automatically when `NODE_ENV=production`.
- `server/src/config/env.js`: Strict startup guards rejecting placeholder `JWT_SECRET`, `ENCRYPTION_KEY`, `META_WEBHOOK_VERIFY_TOKEN`, `USE_MEMORY_DB=true`, and `DEMO_MODE=true` when `NODE_ENV=production`.
- `server/src/seeds/seed.js`: Inserts demo fixtures only when `DEMO_MODE=true` (in production, creates only the owner account, Settings singleton, and AuraDigital BrandKnowledge).
- `client/src/pages/LoginPage.jsx`: Demo prefill button restricted to `import.meta.env.DEV && demoAvailable` (stripped from production bundle).
- `server/nodemon.json`: Watches `../.env` alongside `src/` so `.env` edits reload automatically in dev.
- Safe OAuth diagnostic endpoint: `GET /api/instagram/diagnostic?verifyWithMeta=true` (owner/admin only, never exposes secrets or tokens).

## Known Limitations & Required External Configuration
- **MongoDB**: Local `mongod` is not installed in this machine's environment. A local `.env` is configured with `USE_MEMORY_DB=true` for immediate testing; set `USE_MEMORY_DB=false` and provide `MONGODB_URI` (MongoDB Atlas or `docker compose up -d`) for persistent production storage.
- **Groq API**: Set `GROQ_API_KEY` (and optional `GROQ_MODEL`) in `.env` or via **Paramètres → Configuration Groq AI** to enable live LLM generation. Without it in `DEMO_MODE=true`, clearly labeled structured demo templates (`provider: "demo_template"`) are used.
- **Meta Instagram API (Unified Login)**: `META_APP_ID` (`872265262648315`), `META_CONFIG_ID` (`1050361107437564`), and `INSTAGRAM_REDIRECT_URI` (`http://localhost:5000/api/instagram/auth/callback`) are configured in `.env`. Routes `GET /api/instagram/auth/start` and `GET /api/instagram/auth/callback` use Meta's official **Unified Login** dialog (`facebook.com/v21.0/dialog/oauth` with `config_id`, without overriding `scope`) and exchange codes server-side via `graph.facebook.com/v21.0/oauth/access_token` → `/me/permissions` → `/me/assigned_instagram_accounts`. **Still required in `.env` (server-side only):** `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, and `PUBLIC_MEDIA_BASE_URL` (public HTTPS URL for publishing). No fake token or simulated OAuth success is ever generated.
- **Log security**: Query strings are stripped from `morgan` access logs (`server/src/app.js`) and `errorHandler` (`server/src/middleware/errorHandler.js`) so OAuth `code`/`state` or tokens are never printed in logs.
- **Dependency notice**: `npm install` flagged `multer@1.4.5-lts.2` and `recharts@2.15.4` deprecation/audit notices — consider upgrading to Multer 2.x and Recharts 3.x in a future hardening pass.
- **Chunk size notice**: Vite reports `dist/assets/index-*.js` > 500 kB due to Recharts; route-level lazy code splitting (`React.lazy`) can optimize initial load time later.
- **Compliance**: No unauthorized Instagram scraping, auto-following, or automated cold DM sending is implemented.

## Next Steps
- Supply live `MONGODB_URI`, `GROQ_API_KEY`, and Meta App credentials in production `.env`.
- Run `npm run dev` to explore the full workspace locally at `http://localhost:5173`.
