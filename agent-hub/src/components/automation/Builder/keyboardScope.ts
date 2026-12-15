/** The insertion dialog and picker popovers own their keys. Test the
 * event path too: a close handler may already have removed the dialog. */
export function keyboardOwnedElsewhere(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || document.querySelector('[aria-modal=true]')) return true;
    const scope = event.composedPath().find(el =>
        el instanceof Element && el.matches('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]'));
    return scope instanceof Element && !scope.matches('[data-testid=ndv-drawer]');
}

export function inTextField(event: KeyboardEvent) {
    const node = event.target;
    return node instanceof HTMLElement && (node.isContentEditable ||
        node.matches('input,textarea,select,[role=textbox],[role=combobox]'));
}
