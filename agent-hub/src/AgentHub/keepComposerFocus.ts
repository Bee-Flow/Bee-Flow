// The first message of a chat is sent from the composer on the chat's home; the conversation then shows its own
// composer, and the box that had the focus is gone. The focus goes to the new box instead of the top of the page.
const FRAMES = 6;

export default function keepComposerFocus(): void {
    if (typeof document === 'undefined') return;
    const had = document.activeElement;
    const look = (left: number) => requestAnimationFrame(() => {
        const now = document.activeElement;
        const lost = !now || now === document.body || !now.isConnected;
        if (!lost) {
            // Still the home box (not re-drawn yet): look again; anything else has the focus on purpose.
            if (now === had && left > 0) look(left - 1);
            return;
        }
        const box = document.querySelector<HTMLTextAreaElement>('[data-chat-composer] textarea');
        if (box) box.focus();
        else if (left > 0) look(left - 1);
    });
    look(FRAMES);
}
