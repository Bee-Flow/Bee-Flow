/**
 * The `@` menu of the composer, where its page hands it people and things to
 * mention (a team chat: colleagues, Bee, the project's documents, meetings and
 * tasks), or in a private chat the rows of the "+" menu (mentionTools). The menu follows the word being typed at the caret; picking a row
 * writes `@name ` there and tells the page, which decides what the mention
 * means (a notification, a question for Bee, a source).
 *
 * Without candidates nothing is mounted and no key is taken.
 */
import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject, type TextareaHTMLAttributes } from 'react';
import { MentionMenu, mentionMenuKey, useMentionMenu } from '@/components/projects/workspace/chat/mentionMenu';
import { insertMention, type MentionCandidate } from '@/components/projects/workspace/chat/mentions';
import { mentionTools, type MentionToolsInput } from './mentionTools';
import { useMentionSources } from './mentionSources';

const NONE: readonly MentionCandidate[] = Object.freeze([]);

interface UseComposerMentionsInput {
    candidates?: readonly MentionCandidate[] | null;
    onPick?: (candidate: MentionCandidate) => void;
    input: string;
    setInput: (value: string) => void;
    textareaRef: RefObject<HTMLTextAreaElement | null>;
}

export interface ComposerMentions {
    /** True when the press was the menu's (arrows, Enter, Tab, Escape while it is open). */
    takeKey: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
    /** After every change of the text: where the caret is now. */
    onCaret?: (value: string, caret: number) => void;
    textareaProps?: TextareaHTMLAttributes<HTMLTextAreaElement>;
    overlay: ReactNode;
    /** Starts a mention at the caret, as if `@` was typed (a "+" row, the source bar's plus). */
    start: () => void;
}

export default function useComposerMentions({ candidates, onPick, input, setInput, textareaRef }: UseComposerMentionsInput): ComposerMentions {
    const menuId = useId();
    const menu = useMentionMenu(candidates ?? NONE);
    const nextCaret = useRef<number | null>(null);
    // The caret goes behind what was just written, once the new text is in the box.
    useLayoutEffect(() => {
        const el = textareaRef.current;
        if (!el || nextCaret.current === null) return;
        el.focus();
        el.setSelectionRange(nextCaret.current, nextCaret.current);
        nextCaret.current = null;
    }, [input, textareaRef]);

    if (!candidates) return { takeKey: () => false, overlay: null, start: () => undefined };

    const pick = (candidate: MentionCandidate) => {
        if (!menu.query) return;
        const caret = textareaRef.current?.selectionStart ?? input.length;
        if (candidate.run) {
            // A row of the "+" menu: the `@word` was the way to it, not part of the message.
            nextCaret.current = menu.query.start;
            setInput(input.slice(0, menu.query.start) + input.slice(caret));
            menu.close();
            candidate.run();
            return;
        }
        const next = insertMention(input, menu.query, caret, candidate.token);
        nextCaret.current = next.caret;
        setInput(next.text);
        menu.close();
        onPick?.(candidate);
    };
    const start = () => {
        const el = textareaRef.current;
        const caret = el?.selectionStart ?? input.length;
        const before = input.slice(0, caret);
        const lead = before && !/\s$/.test(before) ? ' @' : '@';
        const text = before + lead + input.slice(caret);
        nextCaret.current = caret + lead.length;
        setInput(text);
        menu.update(text, caret + lead.length);
    };
    return {
        takeKey: event => mentionMenuKey(event, menu, pick),
        onCaret: (value, caret) => menu.update(value, caret),
        textareaProps: {
            onSelect: (event) => { if (menu.query) menu.sync(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length); },
            onBlur: () => menu.close(),
            'aria-autocomplete': 'list',
            'aria-controls': menu.open ? menuId : undefined,
            'aria-activedescendant': menu.open ? `${menuId}-${menu.active}` : undefined,
        },
        overlay: <MentionMenu id={menuId} menu={menu} onPick={pick} />,
        start,
    };
}

/**
 * The "@" menu the composer shows. A team chat has its own (`team`); a private chat's picks from the "+" menu
 * (mentionTools). The rows of that menu exist only late in the composer's render, after its key handler: the
 * handler reaches this menu's keys through `keysRef`.
 */
export function useToolMentions(
    team: ComposerMentions | null,
    keysRef: RefObject<ComposerMentions['takeKey'] | null>,
    box: Pick<UseComposerMentionsInput, 'input' | 'setInput' | 'textareaRef'>,
    tools: MentionToolsInput,
): ComposerMentions {
    // Skills and documents by name are asked for only once an "@" is typed.
    const lists = useMentionSources(!team && box.input.includes('@'), { skills: !!tools.skills, documents: !!tools.documents });
    const offered: MentionToolsInput = {
        ...tools,
        skills: tools.skills ? { ...tools.skills, list: lists.skills } : null,
        documents: tools.documents ? { ...tools.documents, list: lists.documents } : null,
    };
    const own = useComposerMentions({ candidates: team ? null : mentionTools(offered), ...box });
    useEffect(() => { keysRef.current = own.takeKey; });
    return team ?? own;
}
