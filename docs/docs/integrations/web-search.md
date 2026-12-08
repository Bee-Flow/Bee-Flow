---
title: Web search
---

# Web search

Bee Flow exposes a single agent tool — `agent_search` — backed by one of two providers. Pick one in **Admin → AI configuration → Search & retrieval**:

| Provider | Where the search loop runs | Needs | Best for |
|---|---|---|---|
| **Self-hosted (Agent Search + Serper)** | A search service at `SEARCH_SERVICE_URL` that does SERP + page fetch + embed + rerank + cleanup. The bundled compose files point it at this server's own `/api/search`; with a Serper key that search runs in the server itself, the same pipeline as Cloud-only. | Serper.dev API key + a reachable `SEARCH_SERVICE_URL` | Full control of every inference step |
| **Cloud-only (Serper + provider APIs)** | This Node.js server. SERP via Serper, page fetch in-process, embed/rerank/cleanup via your configured providers (Mistral, OpenAI, Cohere, Azure) or the in-process CPU models. | Serper.dev API key + a configured chat/embedding provider | No GPU box required; runs on a small VPS |
| **Disabled** | — | — | Lock down `agent_search` entirely |

The agent always calls the same tool name, so swapping providers is invisible to skills, agents, and automations.

:::note Bing is gone
Microsoft retired the Bing Search APIs on 11 August 2025, so Bing is no longer a provider. On upgrade, an installation that still had Bing selected moves to Cloud-only when a Serper key is set, and to the default otherwise; the Bing key and market are deleted.
:::

## Setup — Cloud-only (recommended for self-hosted)

1. Get a Serper.dev API key at [serper.dev](https://serper.dev/).
2. **Admin → AI configuration → Search & retrieval** → Search Provider: **Cloud-only (Serper + provider APIs)**.
3. Paste the Serper key.
4. **Admin → AI configuration → Search & retrieval → Web search inference**:
   - **Embeddings**: pick a model (or leave empty to inherit the global Embeddings setting).
   - **Reranking**: pick `Cosine similarity` (no extra model), `CPU cross-encoder` (in-process Transformers.js, recommended for self-hosted), `Provider model` (LLM-as-rerank), or `Disabled`.
   - **Webpage cleanup**: pick a chat model that converts raw scraped HTML to compact markdown (e.g. `Ministral 3B` for speed).

## Setup — Self-hosted Agent Search service

1. Set `SEARCH_SERVICE_URL` env var on the server (e.g. `https://services.beeflow.nl`). The bundled compose files already set it to the server's own `/api/search`.
2. **Admin → AI configuration → Search & retrieval** → Search Provider: **Self-hosted (Agent Search + Serper)**.
3. Paste the Serper.dev API key. The search service uses it for SERP retrieval; embeddings / reranking use the providers configured under **Web Search Inference**.

## Search modes

How much work one search does is set by the administrator, not by the model. The mode is chosen under **Admin → AI configuration → Search & retrieval → Agent Search Default Options**:

| Mode | Behavior | Latency | Characters returned |
|---|---|---|---|
| `web` (default) | Full pipeline: SERP → read the best pages → best passages → rerank → cleanup → return | ~2-4 s | ~3000 per read page |
| `web_fast` | Snippet-only — no page fetch, no rerank, no cleanup | ~1 s | ~1500 |

The search service's own API (`POST /api/search/tools/search`) also knows `kb` (the knowledge base only) and `auto` (knowledge base first, then the web); the `agent_search` tool always searches the web, and agents search a knowledge base with their knowledge-base tool.

While no defaults are stored, a `web` search returns 8 results per query, reads the 4 best pages and gives the model 3000 characters of matching passages per read page (`WEB_SEARCH_DEFAULT_RESULTS`, `WEB_SEARCH_DEFAULT_PAGES`, `WEB_SEARCH_DEFAULT_PAGE_CHARS`). Stored defaults win.

What the model chooses per call:

- **The queries.** One call carries every search a question needs: `query` plus up to three more in `queries` (`WEB_SEARCH_MAX_QUERIES`). They run at the same time and come back as one result with one list of sources; a page found by two queries is listed and read once. Each query is its own Google search (one Serper credit).
- **The period** (`recency`: `day`, `week`, `month`, `year`).
- **`mode: "images"`** for pictures instead of pages.

A query that Google answers itself (its answer box) reads no pages, so a quick fact stays quick. From the third model round of one chat turn that looks something up on the web (a search, or a page read with `read_url`), each search and page result ends with a line telling the model to answer from what it has (`WEB_SEARCH_ROUNDS_BEFORE_NUDGE`).

## How "Cloud-only" works under the hood

The cloud-only path is implemented entirely in the Node.js server ([`server/integrations/nodeSearchTools.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/integrations/nodeSearchTools.js)), on the CPU: no Python, no GPU, no external orchestrator:

1. **Google's hits through Serper**, with what Google shows above them: the answer box (a direct answer) and the knowledge panel, plus the date Google shows per hit. The same page is listed once, and one site gives at most three hits. With `recency` (`day`, `week`, `month`, `year`) only hits from that period come back; the agent sets it for news, prices and events. Results are asked for ten at a time (one Serper credit); only a search for more than ten results asks for a second page.
2. **The top pages are read in parallel** through the SSRF-guarded fetch, all within one time budget (`WEB_SEARCH_FETCH_TIMEOUT_MS`, 8 s): a slow page is answered from its snippet instead of holding up the search. Each page is turned into text with its headings, lists and tables kept and menus, cookie banners and scripts dropped, in the character set the page declares. The page's own publication date is read from its metadata. A PDF result is read as text.
3. **Per page, the passages that answer the query**: the page is cut into passages under their headings, scored with BM25 (word matching) and, unless reranking is disabled, a semantic score (the embeddings, or the CPU cross-encoder when that is the rerank method). The agent reads the part of a long page that matters, not its first screen.
4. **The hits are reranked** on title, snippet and those passages (cosine on embeddings, CPU cross-encoder, or LLM-as-rerank), and that order is fused with Google's own, so one misread hit cannot bury Google's best match.
5. **Optionally a cleanup model** condenses each page's passages into compact markdown.
6. The answer is kept for ten minutes per query (`WEB_SEARCH_CACHE_TTL_MS`), so an agent that repeats a search costs no extra Serper credit.

Results are returned in the same shape as the GPU path, with the search date in the header and the site and date per result. The header is tagged `**Mode:** web (cloud)` so admins can verify which path actually ran.

The same page reader serves `read_url`, the tool the agent uses for a URL the user pasted: the full text of a page or a PDF, or with `find` the passages around a phrase.

## Screenshots of web pages

When a browser backend runs (the `browser` sidecar of the bundled compose files), Web Search also offers `web_screenshot`: a picture of one page as a visitor sees it, desktop, tablet or phone width, the first screen or the whole page, or scrolled to a phrase. Cookie banners are closed first (refused where the banner allows it). The picture is shown in the chat at once, stored with the answer, and shown to the model when it can see images. It takes one page view, no agent loop and no tokens of its own; for pages that need clicks or a search first, `browse_web` can keep screenshots for the user as well.

## Verifying which provider ran

Open the steps line above any agent message that used `agent_search`, open the "Searched the internet" step and, as someone who builds in Studio, click "Show technical details". Look at the markdown header inside the result (it is there while the answer is on screen; after a reload only its first characters are kept):

- `**Mode:** web (cloud)` — Cloud-only ran.
- `**Mode:** web` (no `(cloud)` suffix) — a separate Agent Search service ran.

In server logs:

| Provider | Log prefix |
|---|---|
| Self-hosted | `[AgentSearch]` |
| Cloud-only, and Self-hosted on the server's own `/api/search` | `[NodeSearch]` |

## Privacy

Web results pass through the Privacy Shield (`piiDetectionEnabled` in [Privacy Shield](../features/privacy-shield.md) config) before injection into the agent's prompt. Detected entities are tokenised so the model never sees raw PII — useful when search returns news articles with names, emails, phone numbers, IBANs etc.

## Common errors

| Error | Cause | Fix |
|-------|-------|-----|
| `Serper API key not configured` | Cloud-only / Self-hosted picked, no Serper key | Set in **Admin → AI configuration → Search & retrieval**. |
| `Search returned 0 results` | Serper quota exhausted / overly narrow query | Check Serper dashboard; agent retries with different keywords. |
| `Provider rerank failed; returning original order` | LLM-as-rerank model unreachable | Pick a different rerank method. CPU cross-encoder works without any provider. |
