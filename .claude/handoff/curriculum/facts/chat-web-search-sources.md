# Fact sheet — Web search sources under the answer (audience: everyday users)

Read from the working tree on `feat/learning-center-2` (2026-12-10). Strings from
`server/i18n/defaults/en/chat_web_results.js` and `chat_state.js`; components in
`agent-hub/src/components/chat/webResults/`.

## 1. When a search runs

- The switch is **Search the internet** in the composer's **+** menu (`chat_state.tools_web_search`),
  hint *"Let this turn look things up online"*, note *"Search terms go to the internet."*
  (or *"… Your organisation turned this on."*). Shown only when the organisation has a search
  provider and the web-search integration on (`canWebSearch` in `InputArea/index.tsx`).
- With the switch on, the **assistant decides per question** whether to call the search tool
  (`agent_search`, described in `server/integrations/agentSearchTools.js`): up-to-date facts, news,
  weather, prices, technical docs, verifying claims. Given a URL, it reads that page (`read_url`)
  instead of searching.
- Queries are short (2–6 words), in the language that fits; recency (day/week/month/year) for news
  and prices.
- A turn may search freely for **2 rounds** (`WEB_SEARCH_ROUNDS_BEFORE_NUDGE`, configurable); after
  that each result tells the model to answer from what it has (`server/core/webSearch/searchBrake.mts`).
- Organisation policy can block search while a file is attached (covered in `research-web-and-browse`).

## 2. Citation chips (`SourceChip.tsx`)

- The model is told to put the source link **directly after the claim**, link text = site name, and
  **not** to end with a list of sources ("the sources are shown under the answer").
- A link that opens one of the answer's web sources and reads as a citation is drawn as a **small chip
  with the site's name**. It stays a real link (new tab). On hover (300 ms) or keyboard focus it shows a
  preview: the kept picture, title, site, date and snippet.

## 3. The source row under the answer (`WebSourcesStrip.tsx`)

- Drawn by the chat (not by the model) from the answer's searches; **under** the text.
- A few tiles (site, title, picture; up to 5 that fit whole), each opens the page in a new tab without a
  referrer, then one tile **All sources** (or **All photos** for a photos-only answer).
- While the answer is written the row already shows what was found. Once finished, if the answer cites
  sources itself, the row shows only those, marked **Cited**. An answer that cites nothing keeps the
  row in search order.

## 4. The full view (`WebSourcesView.tsx`, `WebResultsFilters.tsx`)

- Opens on the right of the chat (a drawer where there is no room). Tabs **Sources** and **Photos**
  with counts (tab list labelled *Web results*).
- Cited sources lead the list, marked **Cited**. Above: **Quick answer** (the search engine's short
  answer, with **Source**) when there was one; **Searches** list (**All searches**) when more than one.
- Controls (shown only when useful): **Filter sources** (text), **All sites** menu (**Sites**),
  **Period**: Any time / Past week / Past month / Past year, **Sort**: Relevance / Newest first /
  Oldest first / Site A–Z, toggles **With photo** and **PDF**.
- **"{shown} of {total} sources"** and **Clear filters**; **No sources match**.
- Filtering and sorting work on what is on screen: **no new request, no model**.
- Pictures are Bee Flow's own stored copies; site icons are stored copies or a mark drawn from the
  name: **nothing is fetched from a third party** when you look.

## 5. Discrepancy

`lessons/research-web-and-browse.json` (slide `read-it`) still says the answer should "finish with a
**Sources** section". The current tool description tells the model NOT to end with a list of sources;
the sources are the row under the answer.
