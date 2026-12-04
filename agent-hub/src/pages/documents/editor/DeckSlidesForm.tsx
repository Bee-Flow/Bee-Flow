// The slides of a presentation as a form: the title, and per slide its heading
// and its points. Enter starts the next point, Backspace in an empty one
// removes it. What a slide holds beyond points (a chart, cards, a table) is
// named and edited as text. The text itself is the parent's (deckOutline.ts).
// Beside the chat, text selected in a field is reported (`onSelectText`, deckSelection.ts): placing the
// caret in that field again, or Escape, takes it back.

import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import {
    addSlide, coverTitle, moveSlide, parseOutline, removeSlide, serializeOutline, setCoverTitle, setPoints, setSlideTitle, slideCaret,
    type Outline, type OutlinePoint, type OutlineSlide,
} from './deckOutline';
import type { DeckSelection } from './deckSelection';
import { editPlainLine, plainLine } from './inlineMarks';

export interface DeckSlidesFormProps {
    text: string;
    disabled: boolean;
    onText: (text: string) => void;
    /** The slide the person is at, as a place in the text. */
    onCaret: (text: string, caret: number) => void;
    /** The title is written (its field was left). */
    onTitle?: (title: string) => void;
    /** Show the same outline as text. */
    onShowText: () => void;
    /** Text selected in a field (null: no longer). Absent: nothing is reported. */
    onSelectText?: (selection: DeckSelection | null) => void;
}

type Where = Omit<DeckSelection, 'text' | 'line'>;
/** A field's handlers that report what is selected in it; onKeyDown says whether it used the key. */
type Track = (where: Where) => {
    onSelect?: (e: React.SyntheticEvent<HTMLInputElement>) => void;
    onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => boolean;
};

const keyOf = (w: Where) => `${w.slide}:${w.field}:${w.point ?? ''}`;

/** Report the text selected in a field; a caret in the field that holds the selection, or Escape there, takes it back. */
function useTrack(onSelectText: DeckSlidesFormProps['onSelectText']): Track {
    const held = useRef<string | null>(null);
    return (where) => {
        if (!onSelectText) return {};
        const at = keyOf(where);
        return {
            onSelect: (e) => {
                const el = e.currentTarget;
                const text = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
                if (text.trim()) {
                    held.current = at;
                    onSelectText({ ...where, text: text.trim(), line: el.value });
                } else if (held.current === at) {
                    held.current = null;
                    onSelectText(null);
                }
            },
            onKeyDown: (e) => {
                if (e.key !== 'Escape' || held.current === null) return false;
                e.preventDefault();
                e.stopPropagation();
                held.current = null;
                onSelectText(null);
                return true;
            },
        };
    };
}

const FIELD = cx('min-w-0 flex-1 rounded-[var(--ui-radius-md)] border border-transparent bg-transparent px-2 py-1 text-[var(--ui-text)] hover:border-[var(--ui-border)] focus:border-[var(--ui-border-strong)] focus:bg-[var(--ui-bg-surface)] outline-none', TEXT_MD);

/** Where the cursor goes once the outline is on screen again: a field's `data-field`. */
function useFocusAfter() {
    const root = useRef<HTMLDivElement>(null);
    const next = useRef<string | null>(null);
    useEffect(() => {
        if (!next.current) return;
        const el = root.current?.querySelector<HTMLInputElement>(`[data-field="${next.current}"]`);
        next.current = null;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
    });
    return { root, focus: (field: string) => { next.current = field; } };
}

interface PointRowProps {
    slide: number; index: number; point: OutlinePoint; count: number; disabled: boolean;
    onChange: (points: (points: OutlinePoint[]) => OutlinePoint[], focus?: string) => void;
    track: Track;
}

function PointRow({ slide, index, point, count, disabled, onChange, track }: PointRowProps) {
    const { t } = useTranslation();
    const at = (i: number) => `${slide}-${i}`;
    const tracked = track({ slide: slide + 1, field: 'point', point: index + 1 });
    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || tracked.onKeyDown?.(e)) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            onChange((list) => [...list.slice(0, index + 1), { text: '', level: point.level }, ...list.slice(index + 1)], at(index + 1));
        } else if (e.key === 'Backspace' && !point.text) {
            e.preventDefault();
            onChange((list) => list.filter((_, i) => i !== index), index > 0 ? at(index - 1) : `${slide}-title`);
        } else if (e.key === 'ArrowDown' && index < count - 1) onChange((list) => list, at(index + 1));
        else if (e.key === 'ArrowUp') onChange((list) => list, index > 0 ? at(index - 1) : `${slide}-title`);
    };
    const set = (patch: Partial<OutlinePoint>) => (list: OutlinePoint[]) => list.map((p, i) => (i === index ? { ...p, ...patch } : p));
    const deeper = point.level === 0;
    return (
        <li className={cx('group/point flex items-center gap-1', point.level === 1 && 'pl-6')}>
            <span className="size-1.5 shrink-0 rounded-full bg-[var(--ui-text-subtle)]" aria-hidden="true" />
            <input data-field={at(index)} value={plainLine(point.text)} disabled={disabled} className={FIELD}
                aria-label={t('documents_editor.deck.point', 'Slide {slide}, point {point}', { slide: slide + 1, point: index + 1 })}
                placeholder={t('documents_editor.deck.point_placeholder', 'Point')}
                onChange={(e) => onChange(set({ text: editPlainLine(point.text, e.target.value.replace(/[\r\n]+/g, ' ')) }))} onKeyDown={onKeyDown} onSelect={tracked.onSelect} />
            {!disabled && (
                <span className="opacity-0 focus-within:opacity-100 group-hover/point:opacity-100 group-focus-within/point:opacity-100">
                    <IconButton size="sm" icon={deeper ? IndentIncrease : IndentDecrease} disabled={deeper && index === 0}
                        label={deeper ? t('documents_editor.deck.indent', 'Make it a sub-point') : t('documents_editor.deck.outdent', 'Make it a main point')}
                        onClick={() => onChange(set({ level: deeper ? 1 : 0 }), at(index))} />
                </span>
            )}
        </li>
    );
}

interface SlideCardProps {
    slide: OutlineSlide; index: number; count: number; disabled: boolean;
    onEdit: (change: (o: Outline) => Outline, focus?: string) => void;
    onFocus: () => void; onShowText: () => void; track: Track;
}

function SlideTools({ index, count, onEdit }: Pick<SlideCardProps, 'index' | 'count' | 'onEdit'>) {
    const { t } = useTranslation();
    const n = { slide: index + 1 };
    return (
        <span className="flex shrink-0">
            <IconButton size="sm" icon={ArrowUp} label={t('documents_editor.deck.up', 'Move slide {slide} up', n)} disabled={index === 0} onClick={() => onEdit((o) => moveSlide(o, index, -1), `${index - 1}-title`)} />
            <IconButton size="sm" icon={ArrowDown} label={t('documents_editor.deck.down', 'Move slide {slide} down', n)} disabled={index === count - 1} onClick={() => onEdit((o) => moveSlide(o, index, 1), `${index + 1}-title`)} />
            <IconButton size="sm" icon={Trash2} label={t('documents_editor.deck.remove', 'Delete slide {slide}', n)} onClick={() => onEdit((o) => removeSlide(o, index))} />
        </span>
    );
}

function SlideCard({ slide, index, count, disabled, onEdit, onFocus, onShowText, track }: SlideCardProps) {
    const { t } = useTranslation();
    const tracked = track({ slide: index + 1, field: 'title' });
    const points = (change: (list: OutlinePoint[]) => OutlinePoint[], focus?: string) => onEdit((o) => setPoints(o, index, change(o.blocks[index].points)), focus);
    const last = slide.points.length;
    return (
        <li className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2" data-testid="deck-slide" onFocus={onFocus}>
            <div className="flex items-center gap-1">
                <span className={cx('w-5 shrink-0 text-center text-[var(--ui-text-subtle)]', TEXT_SM)} aria-hidden="true">{index + 1}</span>
                <input data-field={`${index}-title`} value={plainLine(slide.title)} disabled={disabled} className={cx(FIELD, 'font-semibold')}
                    aria-label={t('documents_editor.deck.slide_title', 'Title of slide {slide}', { slide: index + 1 })}
                    placeholder={t('documents_editor.deck.slide_title_placeholder', 'Slide title')}
                    onChange={(e) => onEdit((o) => setSlideTitle(o, index, editPlainLine(slide.title, e.target.value)))}
                    onSelect={tracked.onSelect}
                    onKeyDown={(e) => {
                        if (tracked.onKeyDown?.(e) || e.key !== 'Enter' || e.nativeEvent.isComposing || slide.rich) return;
                        e.preventDefault();
                        if (last) onEdit((o) => o, `${index}-0`);
                        else points(() => [{ text: '', level: 0 }], `${index}-0`);
                    }} />
                {!disabled && <SlideTools index={index} count={count} onEdit={onEdit} />}
            </div>
            <div className="pl-6">
                {slide.points.length > 0 && (
                    <ul className="m-0 list-none p-0 pl-2">
                        {slide.points.map((p, i) => <PointRow key={i} slide={index} index={i} point={p} count={last} disabled={disabled} onChange={points} track={track} />)}
                    </ul>
                )}
                {slide.rich && (
                    <p className={cx('m-0 px-2 py-1 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="deck-slide-rich">
                        {t('documents_editor.deck.rich', 'This slide also has text, a table, a chart or cards.')}{' '}
                        <button type="button" onClick={onShowText} className={cx('underline hover:text-[var(--ui-text)]', FOCUS_RING)}>{t('documents_editor.deck.rich_edit', 'Edit it as text')}</button>
                    </p>
                )}
                {!slide.rich && !disabled && (
                    <button type="button" onClick={() => points((list) => [...list, { text: '', level: 0 }], `${index}-${last}`)}
                        className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-md)] px-2 py-1 text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}>
                        <Plus size={14} aria-hidden="true" />{t('documents_editor.deck.add_point', 'Add point')}
                    </button>
                )}
            </div>
        </li>
    );
}

export default function DeckSlidesForm({ text, disabled, onText, onCaret, onTitle, onShowText, onSelectText }: DeckSlidesFormProps) {
    const { t } = useTranslation();
    const track = useTrack(onSelectText);
    const cover = track({ slide: 0, field: 'cover' });
    const outline = useMemo(() => parseOutline(text), [text]);
    const { root, focus } = useFocusAfter();
    const edit = (change: (o: Outline) => Outline, field?: string) => {
        const next = change(outline);
        if (field) focus(field);
        if (next !== outline) onText(serializeOutline(next));
        else if (field) root.current?.querySelector<HTMLInputElement>(`[data-field="${field}"]`)?.focus();
    };
    const { blocks } = outline;
    const title = coverTitle(outline);
    return (
        <div ref={root} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-[var(--ui-bg-subtle)] p-3" data-testid="deck-slides">
            <input data-field="cover" value={plainLine(title)} disabled={disabled}
                className={cx(FIELD, 'flex-none border-[var(--ui-border)] bg-[var(--ui-bg-surface)] !px-3 !py-2 font-semibold')}
                aria-label={t('documents_editor.deck.title', 'Title of the presentation')}
                placeholder={t('documents_editor.deck.title', 'Title of the presentation')}
                onFocus={() => onCaret(text, 0)} onSelect={cover.onSelect} onKeyDown={(e) => { cover.onKeyDown?.(e); }}
                onChange={(e) => edit((o) => setCoverTitle(o, editPlainLine(title, e.target.value)))}
                onBlur={() => { if (title.trim()) onTitle?.(plainLine(title).trim()); }} />
            {blocks.length > 0 && (
                <ol className="m-0 flex list-none flex-col gap-2 p-0">
                    {blocks.map((slide, i) => (
                        <SlideCard key={i} slide={slide} index={i} count={blocks.length} disabled={disabled} onEdit={edit}
                            onFocus={() => onCaret(text, slideCaret(outline, i))} onShowText={onShowText} track={track} />
                    ))}
                </ol>
            )}
            {!disabled && (
                <div>
                    <Button size="sm" variant="secondary" icon={Plus} onClick={() => edit((o) => addSlide(o, o.blocks.length - 1), `${blocks.length}-title`)}>
                        {t('documents_editor.deck.add_slide', 'Add slide')}
                    </Button>
                </div>
            )}
        </div>
    );
}
