# genui-eval

Measures how well models ask for an interface in chat, per format:

| format | tools offered |
|---|---|
| `widgets` | the layer-1 domain widgets (`core/conversation/a2uiWidgets.mts`) plus `show_ui` |
| `express` | `show_ui` with the `express` input only |
| `json` | `show_ui` with the A2UI `messages` input only |
| `visual` | `show_visual` (HTML visuals) |

`json` always runs. The others are loaded when their module exists; a format that cannot be loaded is skipped with the
reason (see the plan the run prints). A module is recognised by its exports: a function or array named `…ToolDefs` /
`…Tools` and a function named `execute…(toolName, args, { a2ui })`. Use `--widgets-module <file>` or
`--visual-module <file>` for another path.

24 fixed synthetic prompts (`prompts.mts`, Dutch and English): weather, comparisons, contact and company cards, KPIs,
timelines, tables, charts, forms, image galleries (fake `/api/storage/file/...` URLs), a dashboard, and five where plain
text is the right answer.

## Run

```sh
cd server
node scripts/genui-eval/run.mts --dry-run                       # the plan, no calls
ANTHROPIC_API_KEY=... node scripts/genui-eval/run.mts           # default model claude-haiku-5-5, all loadable formats
node scripts/genui-eval/run.mts --models claude-haiku-5-5,gpt-5,compat:llama3.1 --formats json,express --prompts weather-nl,chart-en
node scripts/genui-eval/run.mts --replay .genui-eval-out/run-<time>.json   # re-score a recording offline
```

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
A run stops after the first successful UI call, so the cost per run is small.

Replay executes the recorded tool calls again against the current validators, so it also shows what a validator change
does to an old recording. The unit test (`genuiEval.test.js`) replays `fixture.replay.json`.
