/** @jsxImportSource vue */

/** The host supplies the same Lucide artwork as the rest of the shell. */
export function SearchIcon({ symbol, size }: { symbol: string; size: string }) {
    return (
        <svg viewBox="0 0 24 24" class={size} aria-hidden="true">
            <use href={`#${symbol}`} />
        </svg>
    );
}
