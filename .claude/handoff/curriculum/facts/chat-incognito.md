# Fact sheet — Incognito chat (audience: everyday users)

Read from the working tree on `feat/learning-center-2` (2026-12-10). Strings from
`server/i18n/defaults/en/incognito.js`. Rules in `server/core/conversation/incognito.mts`
(+ `incognitoFile.mts`); client in `agent-hub/src/components/chat/incognito/` and
`agent-hub/src/AgentHub/useIncognitoSession.ts`.

## 1. Turning it on

- A labelled button **Incognito chat** (ghost icon) at the top right of the chat home, in both the
  direct chat and an agent chat (`IncognitoToggle.tsx`).
- Tooltip off: *"Start an incognito chat: nothing is saved and no memory is used"*; on: *"Incognito is
  on. Click to turn it off before you send the first message"*.
- The button **disappears once the first message is sent**: the mode is settled for that chat.
  A new chat always starts in normal mode (never sticky). A reload comes back as a normal empty chat.
- While on: a dashed frame around the chat pane and a banner: **Incognito chat** /
  *"Not saved, no memory, and it ends when you leave this chat."* /
  *"Your organisation's compliance logs (such as the knowledge base query log) and usage counts still apply."*

## 2. What is not stored

No conversation row, no messages, no title, no project assignment, no memory read or written, no
uploaded file. The open browser tab holds the conversation and sends the whole history each turn;
when you leave the chat it is gone.

- Attachments are off: *"Attachments are off in an incognito chat: a file would have to be stored to be read."*
  (the add rows stay, inert). Server refusal: *"An incognito chat cannot take attachments. Remove the file, or start a normal chat."*
- **From Documents** and **A webpage** rows are not offered.
- Memory: *"Memory is off in an incognito chat: nothing is read or saved."*
- A file a tool builds (document, workbook, deck, sound, video, image) is sent to the tab as a download
  and not stored (no copy in Documents).
- Tools withheld (`INCOGNITO_WITHHELD_TOOLS`): memory, notebooks, file versions, document create/edit,
  web page tools, reminders, scheduled tasks, knowledge-base ingest, regex rules, publishing a skill.
  The model is told to say in one sentence that such a request needs a normal chat.
- Swarm is not offered (*"This mode is not available in an incognito chat. Pick another model, or start a normal chat."*);
  an agent test chat cannot be incognito.
- Rating an answer still goes; the conversation is never attached to a problem report
  (the **Include conversation** box is not offered).

## 3. What still applies

- Usage and cost row (tokens, model), guardrail events (metadata), the tool egress log (categories),
  the **knowledge base query log** (the organisation's compliance log).
- Tools that read or act in a connected system (mail, Nextcloud, OneDrive, web search) stay and have
  their real effect.
- The Privacy Shield still inspects what is sent (`core/dlp/dlpRunner.js` handles the no-conversation case).
