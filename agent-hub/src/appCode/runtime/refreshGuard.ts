/** The guard lives inside the sealed editor document. No form values leave it.
 * A deferred module must not receive the new module's settings, or its inputs
 * can disappear before the maker has had a chance to keep them. */
const selector = 'input,textarea,select,[contenteditable=true]';

export function draftGuard() {
    const dirty = new WeakSet<Element>();
    const mark = (e: Event) => {
        if (e.target instanceof Element && e.target.matches(selector)) dirty.add(e.target);
    };
    window.addEventListener('input', mark, true);
    window.addEventListener('change', mark, true);
    let hold = false;
    window.addEventListener('message', (e: MessageEvent) => {
        if (!hold || e.source !== window.parent) return;
        if (e.data?.type === 'bf-react-props' || e.data?.type === 'bf-state') e.stopImmediatePropagation();
    }, true);
    return {
        pause() { hold = true; },
        resume() { hold = false; },
        wouldLoseInput(compiled: string, compatible: boolean) {
            for (const field of document.querySelectorAll(selector)) {
                if (!dirty.has(field)) continue;
                const id = field.closest('[data-bf-part]')?.getAttribute('data-bf-part');
                if (!id || !compatible || !compiled.includes(id)) return true;
            }
            return false;
        },
    };
}
