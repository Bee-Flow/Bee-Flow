# Fact sheet — Cards and question forms in chat (audience: everyday users)

Read from the working tree on `feat/learning-center-2` (2026-12-10). UI strings from
`server/i18n/defaults/en/chat_ask_form.js` and `chat_a2ui.js`.

## 1. Two different things the AI can put in an answer

| | Card from the AI (`show_ui` and the `show_*` widgets) | Question form (`ask_user`) |
|---|---|---|
| Server | `server/core/conversation/a2uiTool.mts`, `a2uiWidgets.mts` | `server/core/conversation/askForm.mts` |
| Client | `agent-hub/src/components/chat/a2ui/` | `agent-hub/src/components/chat/askForm/` |
| What it is | A small interface drawn by the chat (A2UI v1.0): table, chart, stats, record, list, comparison, timeline, gallery, calculator, forecast, or a custom card | Buttons or a small form the AI uses when it cannot go on without your answer |
| Turn | Continues: a card may be read-only | Ends: the AI waits for your answer |

Both work in the direct chat and the agent chat. Neither is offered on a run without a person
(a schedule, an automation, a Cowork run): "there is nobody to answer".

## 2. The question form (`ask_user`)

- Field types: choice, multi_choice, yes_no, text, long_text, number (min/max/unit), date, time.
- At most **8 fields** (`ASK_FORM_LIMITS.fields`), at most 8 options per field.
- The AI's own guesses are filled in already (`default`); you can change them.
- **One question whose only answers are buttons** (yes/no, or a choice without "something else"):
  a click **sends at once** and there is no Send button (`pickSends`, `hasSendButton`).
- Otherwise a **Send** button (or the AI's own submit label).
- Optional fields carry **"(optional)"**. A choice may allow an own answer:
  placeholder **"Something else, namely…"**. Number/time/text fields may show suggestions to click.
- Under the form: **"Or just type your answer in the chat"**. Typing is fine.
- Validation lines: **"Fill this in."**, **"Pick an answer."**, **"Fill in a number."**, **"Pick a date."**,
  **"Pick a time."**, **"At least {min}."**, **"At most {max}."**
- After answering, the card folds to one line: **"{name}: filled in"**, or
  **"{name}: answered in the chat instead"** when you typed. Your answers stand in your own message.

## 3. Cards (`show_ui`)

- Validated on the server; a card with errors shows nothing (the AI corrects itself).
- A **button** on a card sends your next message to the AI; your message shows what you pressed
  (screen readers hear **"Pressed:"**; fallback **"Pressed a button"**).
- A card that is too large to send from: **"This is too large to send from the card. Shorten it, or type your answer in the chat."**
- The AI can **update** a card instead of making a new one. The newest version sits under the latest
  answer that changed it and is the only interactive one. **"Version {current} of {total}"** with
  **Previous version / Next version**; an earlier version reads **"Earlier version, read only"**.
- Under every earlier answer that touched the card: a one-line stub with the card's title,
  **"Updated in a later answer"** (jumps down to the live card) or **"Removed in a later answer"**,
  and **"Show this version"** / **"Hide this version"** (read-only copy).
- At most **30 cards** per conversation (`A2UI_LIMITS.surfacesPerConversation`); past that the oldest are
  retired and their earlier answers keep a read-only copy.
- Sources of a card go at the end of the card as a small link.

## 4. Not covered / caveats

- The mobile app's support for these cards was not checked for this lesson.
