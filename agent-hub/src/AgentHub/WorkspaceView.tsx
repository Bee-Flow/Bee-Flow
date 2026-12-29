/** @jsxImportSource vue */
import { defineComponent, onMounted, useTemplateRef } from 'vue';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { MAIN_ID } from '@/ui/SkipLink';

export interface WorkspaceSlots {
    navigation: HTMLElement;
    page: HTMLElement;
    overlays: HTMLElement;
}

/** Vue owns the layout. Leave each slot's children to its page renderer. */
export const WorkspaceView = defineComponent(
    (props: { skipLabel: string; ready: (slots: WorkspaceSlots) => void }) => {
        const navigation = useTemplateRef<HTMLElement>('navigation');
        const page = useTemplateRef<HTMLElement>('page');
        const overlays = useTemplateRef<HTMLElement>('overlays');
        onMounted(() => {
            if (navigation.value && page.value && overlays.value) {
                props.ready({ navigation: navigation.value, page: page.value, overlays: overlays.value });
            }
        });
        return () => (
            <div class="flex h-full bg-[var(--bg-primary)] overflow-hidden">
                {SkipLink(props.skipLabel)}
                <div ref="navigation" class="contents" />
                <main ref="page" id={MAIN_ID} tabindex={-1} class="flex-1 flex flex-col min-w-0 relative outline-none focus-visible:[outline:var(--ui-focus-width)_solid_var(--ui-focus)] focus-visible:[outline-offset:calc(-1*var(--ui-focus-width))]" />
                <div ref="overlays" class="contents" />
            </div>
        );
    },
    { name: 'WorkspaceView', props: ['skipLabel', 'ready'] },
);

/**
 * "Skip to content": the first stop of the Tab key on every page, hidden
 * until it has the focus. Without it a keyboard user tabs past the bell, New
 * chat, Search, six places and the recent chats before reaching the page.
 *
 * It moves the focus to the <main> itself rather than following its #main
 * address: the router owns the address bar, and a hash there is not a page.
 * In a chat it lands in the message box, where the person goes to type.
 */
function SkipLink(label: string) {
    const skip = (e: MouseEvent) => {
        const main = document.getElementById(MAIN_ID);
        if (!main) return;
        e.preventDefault();
        const box = main.querySelector<HTMLTextAreaElement>('[data-testid="chat-message-input"]:not(:disabled)');
        (box ?? main).focus();
    };
    return (
        <a
            href={`#${MAIN_ID}`}
            onClick={skip}
            class={cx(
                'sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:inline-flex focus:items-center',
                'focus:h-[var(--ui-height-control)] focus:rounded-[var(--ui-radius-md)] focus:px-3',
                'focus:bg-[var(--ui-bg-surface)] focus:text-[var(--ui-text)] focus:shadow-[var(--ui-shadow-float)]',
                FOCUS_RING, TEXT_MD,
            )}
            data-testid="skip-to-content"
        >
            {label}
        </a>
    );
}
