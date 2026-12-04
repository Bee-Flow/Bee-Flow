// Whether the person is working with the keyboard or with a pointer, on the page's root (`data-input="keyboard"` or
// `"pointer"`), so a control can show its focus only to someone who moved there with the keyboard. A text field counts
// as focus-visible after a mouse click too, so CSS alone cannot tell them apart. The composer uses it: a click leaves
// its hairline as it is, Tab into it darkens the hairline (no ring: that is the composer's own quiet mark).

/** The keys that move the focus or walk a control; typing letters does not change how the person got there. */
const MOVING_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F6']);

/** Start marking the root with how the person works; returns the way to stop. */
export function trackInputModality(doc: Document = document): () => void {
    const root = doc.documentElement;
    const onKey = (e: KeyboardEvent) => { if (MOVING_KEYS.has(e.key)) root.dataset.input = 'keyboard'; };
    const onPointer = () => { root.dataset.input = 'pointer'; };
    doc.addEventListener('keydown', onKey, true);
    doc.addEventListener('pointerdown', onPointer, true);
    return () => {
        doc.removeEventListener('keydown', onKey, true);
        doc.removeEventListener('pointerdown', onPointer, true);
    };
}
