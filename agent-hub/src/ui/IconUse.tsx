/** @jsxImportSource vue */

/** The host supplies the same Lucide artwork as the rest of the shell. */
export function IconUse(props: { id: string; class?: string }) {
    return (
        <svg viewBox="0 0 24 24" class={props.class} aria-hidden="true">
            <use href={`#${props.id}`} />
        </svg>
    );
}
