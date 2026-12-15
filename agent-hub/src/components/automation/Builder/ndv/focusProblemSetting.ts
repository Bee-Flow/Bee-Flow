/** A help button often precedes the field in DOM order. Prefer the actual editor. */
export function focusProblemSetting(container: HTMLElement | null): boolean {
    const row = container?.querySelector<HTMLElement>('[data-problem="true"]');
    if (!row) return false;
    const target = row.querySelector<HTMLElement>(
        'input:enabled:not([type="hidden"]), textarea:enabled, select:enabled, [contenteditable="true"], [role="combobox"]:not([aria-disabled="true"])',
    ) ?? row.querySelector<HTMLElement>('button:enabled, [tabindex]:not([tabindex="-1"])');
    row.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    target?.focus({ preventScroll: true });
    return true;
}
