# genui-eval

Measures how well models ask for an interface in chat, per format:

| format | tools offered |
|---|---|
| `widgets` | the layer-1 domain widgets (`core/conversation/a2uiWidgets.mts`) plus `show_ui` |
| `express` | `show_ui` with the `express` input only |
| `json` | `show_ui` with the A2UI `messages` input only |
| `visual` | `show_visual` (HTML visuals) |
| `chat` | what a direct chat on the web gets: `ask_user`, `show_ui`, the widgets and four tools that show nothing (`web_search`, `read_url`, `create_spreadsheet`, `create_word_document`) |

The first four use a short stand-in system prompt and measure whether a model can draw an interface. `chat` runs on
the real one (`defaultSystemPrompt()` with the writing style, the reply language and the card rules of
`core/conversation/surfaceGuidance.mts`) and measures whether the model decides right: a card unasked wherever it helps the reader, a form
only for a question that blocks, text for what is prose.

`json` and `chat` always run. The others are loaded when their module exists; a format that cannot be loaded is skipped with the
reason (see the plan the run prints). A module is recognised by its exports: a function or array named `…ToolDefs` /
`…Tools` and a function named `execute…(toolName, args, { a2ui })`. Use `--widgets-module <file>` or
`--visual-module <file>` for another path.

24 fixed synthetic prompts (`prompts.mts`, Dutch and English): weather, comparisons, contact and company cards, KPIs,
timelines, tables, charts, forms, image galleries (fake `/api/storage/file/...` URLs), a dashboard, and five where plain
text is the right answer. In `chat` a form prompt counts only with `ask_user`.

`chat` adds 21 more (`CHAT_PROMPTS`): nine where the data wants a card or the question a form and the prompt does not
say so (eight quarters of revenue, a CRM result, search results, three plans to choose from, open invoices, a day's
calendar, today's headlines with their sources, a one-line weather question, a dinner to plan), and twelve that tempt a card but should stay text (a summary, an e-mail, a list to paste,
two numbers, a how-to, a long explanation, one figure, a question with no data, "in words", an Excel file, arguments,
three phrases).

## Run

```sh
cd server
node scripts/genui-eval/run.mts --dry-run                       # the plan, no calls
ANTHROPIC_API_KEY=... node scripts/genui-eval/run.mts           # default model claude-haiku-5-5, all loadable formats
node scripts/genui-eval/run.mts --models claude-haiku-5-5,gpt-5,compat:llama3.1 --formats json,express --prompts weather-nl,chart-en
node scripts/genui-eval/run.mts --replay .genui-eval-out/run-<time>.json   # re-score a recording offline
```

A `chat` call carries the whole prompt and tool set (about 17k tokens in), so its 45 prompts need a larger budget than
the default: `--formats chat --max-tokens 1500000` per model. Run it before and after a change to the card rules or
the tool descriptions, on a small, a mid-size and a local model; the examples in those texts (what fits which card) are only as good as
that comparison.

Flags: `--models`, `--formats`, `--prompts` (ids), `--max-tokens` (default 200000, total in + out), `--max-calls`
(default 300), `--out` (default `.genui-eval-out`, gitignored), `--dry-run`, `--replay <file>`.

Models: `claude-*` (ANTHROPIC_API_KEY), `gpt-*` (OPENAI_API_KEY), `mistral-*` (MISTRAL_API_KEY), `gemini-*`
(GEMINI_API_KEY or GOOGLE_API_KEY), `compat:<name>` for any OpenAI-compatible endpoint such as Scaleway, IONOS or Ollama
(OPENAI_COMPAT_BASE_URL, OPENAI_COMPAT_API_KEY). A prefix `openai:`, `anthropic:`, `mistral:`, `google:` forces a provider.

## What it records and scores

Per run (prompt x format x model): every model turn (text, tool calls, tokens, latency), then

- decision ok: showed an interface when it should, answered in text when it should
- right tool: the decision is right and the tool is an expected one (the specific widget in `widgets`)
- valid: the call passed the validator/compiler, with up to two repair rounds (the errors go back to the model, as the chat does)
- valid first try, repairs used, tokens in/out, latency

Output: `<out>/run-<time>.json` (replayable) and `.md` (a table per model x format, plus the runs to look at). The
budget is checked before every call: a run that would start past it is dropped and the report says where it stopped.
A run stops after the first successful UI call, so the cost per run is small. In `chat` a call to one of the tools
that show nothing gets a fixed answer and the run goes on (at most three such rounds).

Replay executes the recorded tool calls again against the current validators, so it also shows what a validator change
does to an old recording. The unit test (`genuiEval.test.js`) replays `fixture.replay.json` and, for the
decision, `fixture.chat.replay.json`.
