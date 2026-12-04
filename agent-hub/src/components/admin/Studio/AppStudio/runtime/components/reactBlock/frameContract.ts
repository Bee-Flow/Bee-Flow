/**
 * What a react_block's component can rely on inside its sealed frame: the one text the builder's
 * prompt and the component spec quote (server/appStudio/componentSpecs/types/react_block.js), so
 * the promise to the model and the runtime cannot drift. frameContract.test.ts pins it to the real
 * lists (blockTheme.ts FRAME_VARIABLES, frameDoc.ts SEALED_HELPER_CSS, the emit protocol).
 */
export const REACT_BLOCK_FRAME_CONTRACT = `The component runs in a sealed frame: no network, no storage, no navigation, no popups. Data comes in ONLY as the props named in "inputs"; writes go out ONLY through emit().

Theme variables (always set, follow light/dark and the app palette; use them instead of colours of your own):
  colours  --bf-primary --bf-primary-contrast (text on primary) --bf-primary-soft (10% tint: badges, selected rows) --bf-accent
           --bf-background (page) --bf-surface (cards) --bf-text --bf-text-muted --bf-border
  status   --bf-success --bf-warning --bf-danger
  shape    --bf-radius --bf-shadow (resting card) --bf-shadow-lg (raised) --bf-space (spacing unit: calc(var(--bf-space) * 4))
  type     --bf-font (body, the app's font is embedded) --bf-font-heading (headings: font-family: var(--bf-font-heading))
  The frame's color-scheme matches the app, so native controls follow light/dark.

Helper classes (weightless: your own CSS always wins):
  .bf-btn  .bf-btn--primary  .bf-btn--ghost  button with hover, focus ring and :disabled
  .bf-input   text field          .bf-card   surface + border + radius + shadow + padding
  .bf-pill    small tinted label  .bf-muted  secondary text       .bf-sr  screen-reader-only text

emit(event, value): runs the action wired to that event name in "events" (an unwired name runs nothing). value must be plain JSON, at most 16 KB; at most 10 events per second.
  It returns a Promise<{ ok: boolean }>; it never rejects. ok is true only when the wired action ran to the end; false when a step failed, the server refused it, the viewer declined a confirm, the event is not wired or over a limit, in the editor, or after 2 minutes without an answer. No data of the action comes back: to show new data, bind it as an input and let the app refresh it.
  Pattern: const [busy, setBusy] = useState(false); async function save() { setBusy(true); const { ok } = await emit('save', form); setBusy(false); if (!ok) setError('Could not save'); }  then <button className="bf-btn bf-btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>.

Pitfalls:
  - Never size the block with vh or height: 100%: the frame's height follows your content, so vh is that same height and 100% has nothing to fill. For a fixed-height box (a scrolling list, a canvas) set the node's "height" style knob; the frame then has that height and an element with height: 100vh fills it exactly.
  - The frame clips at its edge: a shadow or focus ring of the outermost element is cut off. Give the root a few px of padding (8px sides, 24px bottom under a --bf-shadow-lg).
  - No fetch, XMLHttpRequest, WebSocket, <img src="https://…">, external fonts or stylesheets: the frame's policy blocks them. Images and fonts only as data: URLs.
  - Only react and react-dom can be imported. One file, a default export.
  - Handle empty inputs: a bound input can be null or an empty list while the app loads it.`;
