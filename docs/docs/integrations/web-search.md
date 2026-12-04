---
title: Web search
---

# Web search

Bee Flow exposes a single agent tool — `agent_search` — backed by one of three providers. Pick one in **Admin dashboard → Whole server → AI configuration → Search & retrieval**:

| Provider | Where the search loop runs | Needs | Best for |
|---|---|---|---|
| **Self-hosted (Agent Search + Serper)** | A search service at `SEARCH_SERVICE_URL` that does SERP + page fetch + embed + rerank + cleanup. The bundled compose files point it at this server's own `/api/search`. | Serper.dev API key + a reachable `SEARCH_SERVICE_URL` | Full control of every inference step |
| **Cloud-only (Serper + provider APIs)** | This Node.js server. SERP via Serper, page fetch in-process, embed/rerank/cleanup via your configured providers (Mistral, OpenAI, Cohere, Azure) or the in-process CPU models. | Serper.dev API key + a configured chat/embedding provider | No GPU box required; runs on a small VPS |
| **Azure Bing Web Search** | Azure Bing v7 API. Snippet-only — no page fetch / cleanup. | Azure Bing key | Compliance-driven deployments where Microsoft is the only allowed cloud |
| **Disabled** | — | — | Lock down `agent_search` entirely |

The agent always calls the same tool name, so swapping providers is invisible to skills, agents, and automations.

## Setup — Cloud-only (recommended for self-hosted)

1. Get a Serper.dev API key at [serper.dev](https://serper.dev/).
2. **Admin dashboard → Whole server → AI configuration → Search & retrieval** → Search Provider: **Cloud-only (Serper + provider APIs)**.
3. Paste the Serper key.
4. **Admin dashboard → Whole server → AI configuration → Providers → Web Search Inference**:
   - **Embeddings**: pick a model (or leave empty to inherit the global Embeddings setting).
   - **Reranking**: pick `Cosine similarity` (no extra model), `CPU cross-encoder` (in-process Transformers.js, recommended for self-hosted), `Provider model` (LLM-as-rerank), or `Disabled`.
   - **Webpage cleanup**: pick a chat model that converts raw scraped HTML to compact markdown (e.g. `Ministral 3B` for speed).

## Setup — Self-hosted Agent Search service

1. Set `SEARCH_SERVICE_URL` env var on the server (e.g. `https://services.beeflow.nl`). The bundled compose files already set it to the server's own `/api/search`.
2. **Admin dashboard → Whole server → AI configuration → Search & retrieval** → Search Provider: **Self-hosted (Agent Search + Serper)**.
3. Paste the Serper.dev API key. The search service uses it for SERP retrieval; embeddings / reranking use the providers configured under **Web Search Inference**.

## Setup — Bing

1. Subscribe to Microsoft Bing Search v7 in Azure.
2. **Admin dashboard → Whole server → AI configuration → Search & retrieval** → Search Provider: **Azure Bing Web Search**.
3. Paste the Azure subscription key. Optionally set a market (e.g. `nl-NL` for Dutch results).

## Search modes

The `agent_search` tool accepts a `mode` argument that controls how much work the pipeline does:

| Mode | Behavior | Latency | Tokens returned |
|---|---|---|---|
| `web` (default) | Full pipeline: SERP → read top-N pages → best passages → rerank → cleanup → return | ~2-4 s | ~2000 per result |
| `web_fast` | Snippet-only — no page fetch, no rerank, no cleanup | ~1 s | ~1500 |
| `kb` | Search the knowledge base only (no web call) | &lt;500 ms | varies |
| `auto` | KB first, fall back to web if no high-confidence match | varies | varies |

`web_fast` is intended for trivial single-fact lookups. The agent picks the mode automatically based on the query — admin defaults live under **Admin dashboard → Whole server → AI configuration → Search & retrieval → Agent Search Default Options**.

## How "Cloud-only" works under the hood

The cloud-only path is implemented entirely in the Node.js server ([`server/integrations/nodeSearchTools.js`](https://github.com/Bee-Flow/Bee-Flow/blob/main/server/integrations/nodeSearchTools.js)), on the CPU: no Python, no GPU, no external orchestrator:

1. **Google's hits through Serper**, with what Google shows above them: the answer box (a direct answer) and the knowledge panel, plus the date Google shows per hit. The same page is listed once, and one site gives at most three hits. With `recency` (`day`, `week`, `month`, `year`) only hits from that period come back; the agent sets it for news, prices and events.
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

Open any agent message that used `agent_search`, expand "How I got this answer", look at the markdown header inside the tool result:

- `**Mode:** web (cloud)` — Cloud-only ran.
- `**Mode:** web` (no `(cloud)` suffix) — Self-hosted Agent Search service ran.
- `**Provider:** Bing Web Search` — Bing ran.

In server logs:

| Provider | Log prefix |
|---|---|
| Self-hosted | `[AgentSearch]` |
| Cloud-only | `[NodeSearch]` |
| Bing | `[BingSearch]` |

## Privacy

Web results pass through the Privacy Shield (`piiDetectionEnabled` in [Privacy Shield](../features/privacy-shield.md) config) before injection into the agent's prompt. Detected entities are tokenised so the model never sees raw PII — useful when search returns news articles with names, emails, phone numbers, IBANs etc.

## Common errors

| Error | Cause | Fix |
|-------|-------|-----|
| `Serper API key not configured` | Cloud-only / Self-hosted picked, no Serper key | Set in **Admin dashboard → Whole server → AI configuration → Search & retrieval**. |
| `Search returned 0 results` | Serper quota exhausted / overly narrow query | Check Serper dashboard; agent retries with different keywords. |
| `Bing Search API error (403)` | Azure subscription expired | Renew Azure subscription. |
| `Bing Search API error (429)` | Provider rate-limited | Raise tier or switch provider. |
| `Provider rerank failed; returning original order` | LLM-as-rerank model unreachable | Pick a different rerank method. CPU cross-encoder works without any provider. |
