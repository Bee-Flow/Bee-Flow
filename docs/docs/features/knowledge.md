---
title: Knowledge bases
---

# Knowledge bases

A **Knowledge Base** (KB) is a collection of documents the assistant can search. Upload PDFs, Markdown, Word, plain text or HTML, paste text, point at a web page, or draw on a table or a meeting tag — Bee Flow chunks, embeds, indexes, and serves citations.

## Two backends

KB ingestion + retrieval can run in either of two backends. Both expose the same `kb_search` tool to agents — choice is invisible to skills and automations.

| Backend | Storage | Pipeline | Best for |
|---|---|---|---|
| **Local (in-process)** — default | Postgres `kb_chunks` table with pgvector | Chunk + embed via global provider (or CPU fallback) + pgvector + PostgreSQL full-text search + RRF + reranker | Self-hosted setups, no GPU box |
| **Remote search-service** | External Postgres / Qdrant on the search-service host | Same pipeline, run by a search service at `SEARCH_SERVICE_URL` | Tenants served by a hosted search service |

Pick under **Admin → AI configuration → Search & retrieval → Knowledge-base provider** (Auto / Local / Remote). See [Limits & Self-host](../admin/limits-and-self-host.md) for switching, vector-dim reconciliation, and re-ingest semantics.

## Embedding model

Picked under **Admin → AI configuration → Search & retrieval**. Common choices:

| Model | Provider | Dim | Notes |
|---|---|---|---|
| `mistral-embed` | Mistral | 1024 | Multilingual, default for most self-hosted setups |
| `text-embedding-3-small` | OpenAI / Azure OpenAI | 1536 | English-strong |
| `text-embedding-3-large` | OpenAI / Azure OpenAI | 3072 | Best quality, more expensive |
| `multilingual-e5-small` | In-process CPU (Xenova) | 384 | Used as fallback when no provider is configured. MIT, ~470 MB on disk |

The Web Search Inference panel can override per-feature so web-search and KB can use different embed models if needed.

## Chunking

Documents are sliced with a sliding window:

| Knob | Default | Env var | Also read (pre-rename) |
|------|---------|---------|------------------------|
| Per-chunk token cap | 800 tokens | `KB_PER_CHUNK_TOKENS` | `EMAIL_KB_PER_CHUNK_TOKENS` |
| Total tokens injected into prompt | 4000 | `KB_INJECT_TOKENS` | `EMAIL_KB_INJECT_TOKENS` |

The `EMAIL_KB_*` names are the pre-rename spelling of the same two knobs and are still read, so an operator who tuned those does not silently fall back to the defaults on upgrade. The new name wins when both are set.

After chunking, the ingestion pipeline:

1. Hashes each chunk for content dedup — byte-identical content is skipped.
2. Computes a 64-bit simhash and treats a document within **Hamming distance 3** of an existing one as a near-duplicate. This threshold is a hard-coded default, not an env var; the ingest caller decides what to do with a hit (`skip` keeps the first, `replace` keeps the latest, `merge` folds them into one entry).
3. Embeds via the configured embedding model (provider → CPU fallback).
4. Inserts into `kb_chunks` (or upserts the remote search-service index when `kb_provider = remote`).

Re-ingesting an unchanged document is a no-op. The local pipeline auto-detects the embedding dim on first ingest and ALTERs `kb_chunks.embedding` to match — no manual schema migration when switching models; stored chunks are re-embedded by themselves (see [Operational notes](#operational-notes)).

## Supported file types

| Format | Notes |
|--------|-------|
| PDF | Text from the PDF's text layer. A scanned PDF without a text layer is read only when Azure Document Intelligence is switched on (it then handles every file type); otherwise the document is not ingested and says so. |
| Plain text (.txt) | UTF-8 expected. |
| Markdown (.md) | Headings preserved as chunk anchors. |
| HTML | Stripped of `<script>` / `<style>`; whitespace normalised. |
| Email (.eml) | Headers and body extracted separately; `From:` / `Subject:` / `Date:` retained as metadata. |
| Word (.docx) | Paragraph and heading-aware. |
| CSV | Each row becomes a small chunk with column headers prefixed. |
| URL (web page) | Fetched, HTML-cleaned, then ingested as HTML. |

Source kinds that can be created today are: pasted text, uploaded files, a web page, a meeting tag, a table and a **cloud folder**.

A cloud folder is a folder in Nextcloud, OneDrive or Google Drive that is read into the knowledge base as the person who added it. It refreshes manually, on a schedule, or **on change**: an on-change folder is checked about every five minutes (`KB_CLOUD_CHANGE_POLL_SECONDS`, default 300) by comparing a cheap change marker, so a folder that did not change costs one small request, and with the Nextcloud connector a file change triggers the check immediately. Files are matched by the storage's own file id, so a rename or a move keeps the document. It reads the same formats as an upload, plus native Google Docs, Slides and Sheets (as their Office export). Limits, each with `0` meaning no limit: `KB_CLOUD_MAX_FILES` (default 2000 files per folder) and `KB_CLOUD_MAX_FILE_MB` (default 50 MB per file). See [Knowledge bases in Studio](../studio/knowledge-bases.md#cloud-folders).

Uploads in Studio are capped at 20 files at a time, 20 MB each; files over the limit are named and refused in the browser rather than 413'd. The API's own JSON body limit is 20 MB and is not configurable by environment variable.

## How a search runs

Local search uses the same retrieval engine for Studio test questions, attached chat knowledge, agents, notebooks and the built-in search service. The calling channel still decides how many passages fit and whether it asks a model to search. An independently hosted remote search service controls its own retrieval behavior.

1. **Index the document.** Bee Flow splits text along sections, protects table rows and keeps headings. It uses the first line of the screened document as short context when a passage lacks that line. This context helps search while the displayed passage and page stay tied to the original text. Refresh or reindex existing sources to populate the new context and word index.
2. **Search in the appropriate language.** A supplied language tag takes precedence. Otherwise Bee Flow uses script and word clues where available. Unicode word segmentation and the simple index work even without a language-specific stemmer. A multilingual embedding model is necessary for semantic searches across languages. Coverage varies by model and language.
3. **Choose the search depth.** Short questions use a smaller candidate pool. Two questions or two distinct years can trigger two searches. For short follow-ups in local direct and agent chat, a recent query vector may contribute context. This is scoped to the asker, conversation, selected bases, filters and embedding configuration. No previous message text is sent for this step.
4. **Combine evidence.** Keyword search starts alongside query embedding. It tries all terms together before matching individual terms. PostgreSQL chooses an exact scan or the vector index. Iterative HNSW scans on supported pgvector versions help when a filter removes many matches. Reciprocal rank fusion combines the two lists. A matching section can bring in neighboring passages from the same document. For linked table rows, a bounded relation lookup can add related records from the authorized bases.
5. **Rank the passages.** The server tries llama.cpp, a configured provider, Azure, the CPU cross-encoder or a sidecar according to availability. Interactive searches bound the wait for embedding and reranking separately. If ranking times out, the original fusion scores keep their own scale. Numeric differences and distinct section headings survive duplicate removal.

### Narrow a local search

Combine a topic with an optional filter, for example `renewal type:meeting date:2026-03` or `travel version:2.1`. The type matches the stored source type. The version matches the document's version metadata. A date accepts a year, month or day and uses the event date, meeting date, document date or creation date in that order. Filters apply to both search paths before the result limit. Filtered searches omit linked rows from other documents.

### Check quality

Run `node --test core/kb/multilingualRetrieval.test.js` from the server directory to measure keyword retrieval on 200 synthetic queries. It also checks isolation and empty results. Run `node scripts/kb-model-benchmark.mjs` with both CPU models already cached to compare multilingual E5 and BGE on ten cross-language examples offline. The script reports top-ranked matches, retention after filtering and warm reranking time.

These checks measure retrieval. For answer quality, use representative questions with expected passages, required facts and cases that should produce no answer. Review the cited passages for support, compare correct refusals and measure time to first text separately from total time. Use only approved test data.

For reviewed answer sets, pipe JSON Lines into `node scripts/kb-evaluate.mjs` from the server directory. Use opaque passage IDs and one record per question. An empty `relevant` list marks an unanswerable question. A reviewer labels correctness, supported claims, refusal and unauthorized disclosure.

```json
{"language":"en","relevant":["p1"],"retrieved":["p1"],"correct":true,"refused":false,"supportedClaims":1,"claims":1,"unauthorized":false,"retrievalMs":90,"firstTextMs":420,"totalMs":970}
{"language":"en","relevant":[],"retrieved":[],"correct":true,"refused":true,"supportedClaims":0,"claims":0,"unauthorized":false,"retrievalMs":40,"firstTextMs":52,"totalMs":52}
```

The report groups quality and 95th-percentile latency by language. The overall gate requires both kinds of questions, at least 95% recall at ten, 95% answer accuracy, 98% supported claims, 95% correct refusals and zero unauthorized disclosures. Timing is reported separately so deployments can set targets for their own hardware.

## Citations

Sources are returned to the agent as numbered blocks:

```
### Source 1: Q3-2025-Report.pdf
…3 sentences from the chunk…

### Source 2: Strategy-meeting-notes.md
…3 sentences…
```

If the agent's `config.includeSourceReferences = true`, citations are rendered as a separate UI block (cards) below the answer, and the agent is instructed not to inline `[1]`-style markers in prose.

Click a citation card to jump to the original document.

![KB-cited reply with source cards](../img/screenshots/features/knowledge-citations/)

## Which KBs a turn may search

An agent's bases are the ones on its own configuration (`config.knowledge_base_ids`), picked in the agent's Knowledge panel. A direct chat can also carry its own bases (`direct_conversations.knowledge_base_ids`), attached from the knowledge pill in the composer. There is no message-prefix syntax for pinning a base for a single turn.

Before retrieval, the list is narrowed by **who is asking** — and this can only ever *remove* bases. A base is searched only for someone who may see it; everyone else gets the same answer with that base left out, never an error. An unauthenticated visitor to an embedded agent has no identity to evaluate, so the rule shifts rather than the identity: of the bases the owner chose, only the ones their organisation published to itself may face the public internet. A draft is unfinished, and a group-restricted base was restricted on purpose.

## Operational notes

- **Switching embedding model**: the embedding model is an instance-wide setting, not a per-KB one. Saving a new model re-embeds the stored chunks in the background, from the text already stored (also at boot, and before the next local ingest, if a switch was not finished); until that finishes, a model with another dimension leaves search on keywords only. This applies to the local backend; with the remote search service, that service's own model writes the vectors. (A `knowledge_bases.embedding_model` column exists from an earlier design and no longer decides which model is used.)
- **Storage**: the embedding is the part you can compute exactly — 4 bytes per dimension, so 4 KB per chunk at 1024 dims and 1.5 KB at 384 (the CPU fallback). The chunk text itself varies with your documents; at the 800-token cap, budget a few KB. Treat any total as an order of magnitude, not a quote.
- **Cost**: embedding is charged per token by whichever provider you configured, so the bill scales with how much you ingest and re-ingest — there is no flat figure. Self-hosted and CPU-fallback embedding cost nothing per call.
- **Privacy**: chunks live alongside your Postgres. Nothing is sent to the embedding provider beyond the chunk text — no metadata, no IDs.

## Where to next

- [Studio → Knowledge bases](../studio/knowledge-bases.md) — UI walkthrough.
- [Privacy shield](privacy-shield.md) — what's redacted before chunks reach the embedding provider.
