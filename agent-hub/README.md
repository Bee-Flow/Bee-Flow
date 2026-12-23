# Bee Flow — Frontend (`agent-hub`)

Agent Hub is the shared TypeScript frontend for Bee Flow deployments, including
the SaaS at [beeflow.nl](https://beeflow.nl), self-hosted installs, and
the embedded Nextcloud ExApp shipped via the
[Bee Flow Nextcloud connector](../nextcloud-connector/README.md).

> **License**: Sustainable Use Licence (fair-code). You can use, modify and
> self-host this software for free. You cannot offer it to third parties as a
> paid service without a commercial agreement. See [LICENSE.md](./LICENSE.md).

## Shared Vue workspace

Every signed-in user who opens Agent Hub gets the same Vue 3 workspace.
The web app and Nextcloud use the same source with different asset and API
paths. Desktop loads the web app. The separate mobile client, marketing
site and standalone routes do not use this workspace.

- [WorkspaceView](src/AgentHub/WorkspaceView.tsx) owns navigation, the main
  landmark, keyboard skip link and overlay placement. [Workspace](src/AgentHub/Workspace.tsx)
  mounts the existing React pages into those slots. The session, query cache,
  routing, permissions and licensed modules keep their existing providers.
- The [sidebar controls](src/components/shell/sidebar/SidebarNavigation.tsx),
  [chat home](src/components/chat/home/ChatHomeViews.tsx), [agent introduction](src/components/shell/WelcomeViews.tsx)
  and search results use Vue. The OneSpace panel takes the same greeting in
  its compact layout. The live composer, conversations, Studio and Admin
  pages still use React.

Use Vue 3 and strict TypeScript for new workspace views. Move one view at a
time, with a typed model and callbacks. Keep one implementation in Agent Hub
for every host. The connector handles integration and delivery.

1. Put `/** @jsxImportSource vue */` at the top of a Vue TSX file. Keep the
   view independent of React hooks and elements.
2. While the parent uses React, pass a render function to
   [useVueView](src/ui/useVueView.ts) and attach the returned ref to one
   persistent empty div. Mount or unmount the entire adapter together.
   Within Vue, compose Vue views directly.
3. Exercise changes in identity, roles, language, keyboard navigation and a
   suspended page. Check both the web build and the Nextcloud browser
   fixture. The workspace tests cover draft preservation and isolation.

## Shared search UI

Web and Nextcloud use the same search components in both production builds.
React hooks own the search query, access checks, keyboard handling and recent
history. `SearchContent.tsx` loads the result views when search opens.
`SearchHost.tsx` patches the view and unmounts it on close. It also provides
the shell's Lucide icons as SVG definitions scoped to that instance.

Edit the result groups, recent items, history and encrypted chat notice in
`src/components/shell/SearchViews.tsx` and individual rows in `ResultRow.tsx`.
These files use TypeScript with `@jsxImportSource vue`. Pass data and callbacks
through `SearchModel` and keep requests and storage in the existing hooks.
The overlay and full results page share these views.

Run `npm run test -- --run src/components/shell/SearchContent.test.tsx src/components/shell/SearchOverlay.test.tsx src/components/shell/SearchOverlay.scopes.test.tsx src/components/search/SearchResultsPage.test.tsx src/components/shell/searchHighlight.test.ts`
from this directory to check both entry points.

## Status

This SPA is shipped publicly so that:

1. Nextcloud App Store reviewers can audit the source of the embedded app.
2. Self-hosters can build it themselves and verify what runs in the iframe.
3. Bug reports + community PRs are easier when the code is open.

The companion Bee Flow server lives in [`../server`](../server/README.md) in
this monorepo. The SPA is purely a client — it talks to the server via
REST + SSE; nothing of the SaaS-only logic ships in this directory.

## What this is — and isn't

- ✅ Vue 3, React 19 and TypeScript, bundled with Vite
- ✅ All UI for chat, agents, knowledge bases, integrations, admin panels
- ✅ i18n via [`./src/i18n`](./src/i18n)
- ✅ Builds to a fully-static `dist/` that any web server can serve
- ❌ Not a Bee Flow server — this is the client only
- ❌ Not a Nextcloud app on its own — the connector packages it for the App Store

## Quick start (development)

```bash
git clone https://github.com/Bee-Flow/Bee-Flow.git
cd Bee-Flow
cp .env.example .env       # ports + VITE_* vars live at the repo root
cd agent-hub
npm install
npm run dev
```

Vite reads its env files from the repo root (`envDir: '..'` in
[vite.config.js](./vite.config.js)), so configure the root `.env`, not one
inside `agent-hub/`. The dev server starts on the port set by `CLIENT_PORT`
(`.env.example` sets 5176; the built-in fallback is 5175) and proxies `/api`,
`/auth`, `/agents`, etc. to the backend on `SERVER_PORT` (default 3001) —
leave `VITE_API_URL` empty in dev so requests stay same-origin.

To run the backend and frontend together, use `npm run dev:all` at the repo
root.

## Build

```bash
npm run build              # → dist/
npm run preview            # serve dist/ on http://localhost:4173
```

The bundle is fully static. Drop `dist/` behind any reverse proxy (Nginx,
Caddy, Cloudflare Pages) and point the API requests at your Bee Flow server.

## Environment variables

Set in the repo-root `.env` (see the root `.env.example`):

| Variable       | Default | Purpose                                                            |
|----------------|---------|--------------------------------------------------------------------|
| `VITE_API_URL` | empty   | Base URL of the Bee Flow server. Empty = same-origin (dev proxy)   |
| `CLIENT_PORT`  | `5175`  | Dev-server port (`.env.example` sets 5176); `strictPort` — no drift |
| `SERVER_PORT`  | `3001`  | Backend port the dev proxy targets                                 |

## Project layout

```
src/
├── main.tsx                   Entry point
├── App.tsx                    Root + auth-gating render-tree
├── AppRoutes.tsx              Public router shell: marketing site, embeds, and the door to the signed-in app
├── router/                    The route pattern matcher and history helpers under the route tables
├── AuthedApp.tsx              Session hydration (/auth/user, /auth/my-permissions)
├── authedApp/                 Session and navigation context, route guards, the signed-in route table
├── AgentHub.tsx, AgentHub/    Main app shell and its chat views
├── pages/                     Top-level routes (login, admin dashboard, settings, public forms, …)
├── components/
│   ├── chat/                  Conversation UI + tool-result rendering
│   ├── admin/                 Admin panels and Studio (agents, apps, automations, …)
│   └── …                      One folder per feature (automation, knowledge, projects, …)
├── api/                       Every call to the server: typedRequest.ts (apiRequest, apiFetch, apiJson)
│                              and apiTypes.generated.ts, the request types per operation
├── hooks/                     Shared hooks and stream state
├── editor/                    The document editor; the server's markdown bundles are built from it
├── marketing/                 The public site (home, pricing, product website)
├── moduleRuntime/             Loads the Studio apps that installed Hub modules bring
├── shared/                    Code shared with the server and the mobile app (shared/expr is a
│                              generated copy of server/shared/expr)
├── i18n/                      English defaults; en-defaults.js is generated from server/i18n/defaults/en
├── config/, constants/        Catalogues and constants
├── lib/, utils/               Helpers (OAuth popups, OPAQUE, scoped storage, logging, …)
├── demo/                      Demo hosts with their fixtures
├── telemetry/                 Optional browser telemetry, off unless a production build has a token
└── test/                      Shared test helpers
```

New files are TypeScript. The layers point one way: `api/` and `hooks/` never
import from `components/` or `pages/`, and `components/` never from `pages/`.
Several files here are generated (`api/apiTypes.generated.ts`,
`i18n/en-defaults.js`, `shared/expr/`): change their source and regenerate, as
the root [`CLAUDE.md`](../CLAUDE.md) describes, instead of editing them.

Tests are colocated with their source (vitest): `npm run test:run`, plus
`npm run typecheck` and `npm run lint`.

## Contributing

We welcome bug reports, feature requests, and PRs.

- Open an issue first for non-trivial changes — saves rework.
- Run `npm run lint` and `npm run build` before pushing.
- See [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

## Security

Found a vulnerability? Please disclose responsibly via **tomkooy@beeflow.nl**.
See [SECURITY.md](./SECURITY.md).

## Trademarks

"Bee Flow" and the bee logo are trademarks of Bee Flow B.V. The Sustainable
Use Licence does not grant trademark rights — please don't ship a fork under
the Bee Flow name.

## Questions

- Commercial / hosted SaaS: **tomkooy@beeflow.nl**
