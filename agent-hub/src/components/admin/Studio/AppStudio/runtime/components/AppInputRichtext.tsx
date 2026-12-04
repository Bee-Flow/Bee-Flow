import { Bold, Italic, Link2, List, ListOrdered, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useFormField } from '../formContext';
import { useBlurChange } from '../useInputChange';
import { Field } from '../uiBits';
import useValueFrom from '../useValueFrom';
import type { BindingInput } from '../resolveBinding.types';
import type { NodeProps } from './appNode.types';
import { logger } from '@/utils/logger';

/**
 * App Studio runtime — 'input_richtext'. Spec: server/appStudio/componentSpecs.js.
 *
 * A what-you-see editor whose VALUE is still markdown.
 *
 * It used to be a markdown SOURCE box with a preview toggle, which meant the
 * person writing an internal note looked at `**spoed**` and a stack of `- `
 * while typing, and had to press Preview to find out what they had written.
 * Markdown is a fine storage format and a poor writing surface for anyone who
 * did not ask for it.
 *
 * So: a contentEditable showing real bold, real italics, real bullets — and a
 * serializer that turns that back into markdown on every keystroke. Storage,
 * the CSV exports and every markdown reader downstream are unchanged; only the
 * thing under the cursor is different.
 *
 * The supported subset is deliberately small — bold, italic, links, bulleted
 * and numbered lists — because every token here has to survive a round trip
 * (markdown → DOM → markdown) unchanged. A feature that cannot make that trip
 * intact silently eats someone's note the second time they open it.
 *
 * NO HTML IS EVER TRUSTED. Incoming markdown is escaped before any tag is
 * added, and the only tags that reach innerHTML are the ones written here.
 */

// Quotes too: a link's href lands inside an attribute, and an unescaped `"`
// there lets `[x](https://a"onmouseover="…)` add its own event handler.
const escapeHtml = (s: string) => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Inline markdown → HTML, over the escaped text only. */
function inlineToHtml(md: string) {
    let s = escapeHtml(md);
    // Links first: their label may itself be bold or italic. Label and href
    // come from `s`, which is already escaped; escaping them again would turn
    // the `&` in a query string into a literal `&amp;`.
    s = s.replace(/\[([^\]]*)\]\(([^)\s]*)\)/g, (m, label, href) => {
        const safe = /^(https?:|mailto:|\/)/i.test(href) ? href : '';
        return `<a href="${safe}">${label || href}</a>`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return s;
}

/**
 * Markdown → the HTML the editor edits. Blocks become <div>s and lists become
 * real <ul>/<ol>, which is what execCommand produces too — so what the parser
 * writes and what typing produces are the same shapes, and the serializer only
 * ever has one grammar to read.
 */
export function markdownToHtml(md: {}) {
    const lines = String(md ?? '').split(/\r?\n/);
    const out = [];
    let list: string | null = null;
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

    for (const line of lines) {
        const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
        const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
        const want = bullet ? 'ul' : numbered ? 'ol' : null;
        if (want) {
            if (list !== want) { closeList(); out.push(`<${want}>`); list = want; }
            out.push(`<li>${inlineToHtml((bullet || numbered)?.[1] ?? '')}</li>`);
            continue;
        }
        closeList();
        out.push(line.trim() ? `<div>${inlineToHtml(line)}</div>` : '<div><br></div>');
    }
    closeList();
    return out.join('');
}

/** One node's inline content → markdown. */
function inlineToMarkdown(node: Node): string {
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    const inner = Array.from(el.childNodes).map(inlineToMarkdown).join('');
    switch (el.tagName) {
        case 'BR': return '\n';
        // A wrapper with no text is not emphasis, it is leftover markup — and
        // `****` in the stored value would render as literal asterisks.
        case 'B': case 'STRONG': return inner.trim() ? `**${inner}**` : inner;
        case 'I': case 'EM': return inner.trim() ? `*${inner}*` : inner;
        case 'A': {
            const href = el.getAttribute('href') || '';
            return href ? `[${inner}](${href})` : inner;
        }
        default: return inner;
    }
}

/** The editor's DOM → markdown. The inverse of markdownToHtml. */
export function htmlToMarkdown(root: HTMLDivElement) {
    const blocks = [];
    for (const child of Array.from(root.childNodes)) {
        const el = child.nodeType === 1 ? child as Element : null;
        if (el && (el.tagName === 'UL' || el.tagName === 'OL')) {
            const ordered = el.tagName === 'OL';
            Array.from(el.children).forEach((li, i) => {
                blocks.push(`${ordered ? `${i + 1}.` : '-'} ${inlineToMarkdown(li).trim()}`);
            });
            continue;
        }
        if (el && (el.tagName === 'DIV' || el.tagName === 'P')) {
            blocks.push(inlineToMarkdown(el).replace(/\n+$/, ''));
            continue;
        }
        const loose = inlineToMarkdown(child);
        if (loose) blocks.push(loose);
    }
    // A trailing empty block is what pressing Enter leaves behind; keeping it
    // would grow the stored value by one newline every time the note is saved.
    return blocks.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
}

interface InputRichtextProps {
    name?: string;
    label?: string;
    required?: boolean;
    defaultValue?: string | null;
    placeholder?: string | null;
    valueFrom?: BindingInput;
}

/** One toolbar button. Mousedown, not click: by click time the selection is
 *  already gone, so Bold would have nothing to embolden. */
function ToolbarButton({ icon: Icon, onPress, title }: { icon: LucideIcon; onPress: () => void; title: string }) {
    return (
        <button
            type="button"
            title={title}
            aria-label={title}
            onMouseDown={(e) => { e.preventDefault(); onPress(); }}
            className="inline-flex items-center justify-center w-7 h-7 [color:var(--text-secondary)] [border-radius:var(--app-radius)] bfa-input_richtext__tool"
        >
            <Icon className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
    );
}

export default function AppInputRichtext({ node }: NodeProps<InputRichtextProps>) {
    const { t } = useTranslation();
    const { name, label = t('studio_apps_runtime.rich_text.content', 'Content'), required = false, defaultValue = null, placeholder = null } = node.props || {};
    const { value, setValue, error } = useFormField<string>({ name, defaultValue: defaultValue ?? '', required, label });
    useValueFrom(node, setValue);
    const boxRef = useRef<HTMLDivElement>(null);
    // What we last WROTE into the form. Any incoming value different from this
    // came from outside (valueFrom, a reset, an edit opening a saved note) and
    // is the only case where the DOM may be rebuilt — rebuilding it on our own
    // keystrokes would drop the caret to the start of the box on every letter.
    const lastRef = useRef<string | null>(null);
    const [linking, setLinking] = useState(false);
    const [href, setHref] = useState('');
    const id = `${node.id}-input`;
    const text = value ?? '';

    useEffect(() => {
        const el = boxRef.current;
        if (!el || text === lastRef.current) return;
        lastRef.current = text;
        el.innerHTML = markdownToHtml(text);
    }, [text]);

    const commit = () => {
        const el = boxRef.current;
        if (!el) return;
        const md = htmlToMarkdown(el);
        lastRef.current = md;
        setValue(md);
        return md;
    };
    // onChange (schema 3): once per edit, when the editor loses focus with a new value.
    const blurChange = useBlurChange(node, name);

    // execCommand is deprecated and still the only thing every browser
    // implements for this. styleWithCSS off keeps bold as <b> rather than a
    // <span style>, which the serializer would read as plain text.
    const exec = (cmd: string, arg?: string) => {
        const el = boxRef.current;
        if (!el) return;
        el.focus();
        try {
            document.execCommand('styleWithCSS', false, 'false');
            document.execCommand(cmd, false, arg);
        } catch (err) { logger.debug('an unsupported command leaves the text alone', err); }
        commit();
    };

    return (
        <Field part="input_richtext" id={id} label={label} required={required} error={error}>
            <div
                className="flex flex-col border overflow-hidden bfa-input_richtext__frame"
                style={{ borderColor: error ? 'var(--error)' : 'var(--border-default)', borderRadius: 'var(--app-radius)', background: 'var(--bg-primary)' }}
            >
                <div
                    className="flex items-center gap-0.5 px-1.5 py-1 border-b [border-color:var(--border-default)]! [background:var(--bg-tertiary)] bfa-input_richtext__toolbar"
                    role="toolbar"
                    aria-label={t('studio_apps_runtime.rich_text.formatting', 'Formatting')}
                >
                    <ToolbarButton icon={Bold} onPress={() => exec('bold')} title={t('studio_apps_runtime.rich_text.bold', 'Bold')} />
                    <ToolbarButton icon={Italic} onPress={() => exec('italic')} title={t('studio_apps_runtime.rich_text.italic', 'Italic')} />
                    <ToolbarButton icon={List} onPress={() => exec('insertUnorderedList')} title={t('studio_apps_runtime.rich_text.bullets', 'Bulleted list')} />
                    <ToolbarButton icon={ListOrdered} onPress={() => exec('insertOrderedList')} title={t('studio_apps_runtime.rich_text.numbered', 'Numbered list')} />
                    <ToolbarButton icon={Link2} onPress={() => setLinking((v) => !v)} title={t('studio_apps_runtime.rich_text.link', 'Link')} />
                </div>

                {/* An inline field rather than window.prompt: a prompt is blocked
                    outright inside the Nextcloud embedding, where the button
                    would simply do nothing. */}
                {linking ? (
                    <div className="flex items-center gap-1.5 px-1.5 py-1 border-b [border-color:var(--border-default)]!">
                        <input
                            value={href}
                            autoFocus
                            onChange={(e) => setHref(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key !== 'Enter') return;
                                e.preventDefault();
                                if (href) exec('createLink', href);
                                setLinking(false); setHref('');
                            }}
                            placeholder="https://…"
                            aria-label={t('studio_apps_runtime.rich_text.link_address', 'Link address')}
                            className="min-w-0 flex-1 px-2 py-1 text-xs outline-none [background:var(--bg-primary)] [color:var(--text-primary)]!"
                        />
                        <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); if (href) exec('createLink', href); setLinking(false); setHref(''); }}
                            className="px-2 py-1 text-xs font-medium [color:var(--app-primary-text,var(--app-primary))]!"
                        >
                            {t('studio_apps_runtime.rich_text.add', 'Add')}
                        </button>
                        <button type="button" onClick={() => { setLinking(false); setHref(''); }} aria-label={t('studio_apps_runtime.rich_text.cancel', 'Cancel')} className="p-1 [color:var(--text-secondary)]">
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                    </div>
                ) : null}

                <div
                    ref={boxRef}
                    id={id}
                    role="textbox"
                    aria-multiline="true"
                    aria-label={label}
                    aria-required={required || undefined}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    contentEditable
                    suppressContentEditableWarning
                    data-app-richtext="true"
                    data-placeholder={placeholder || t('studio_apps_runtime.rich_text.richtext_placeholder', 'Write here…')}
                    onInput={commit}
                    onFocus={() => blurChange.focus(lastRef.current ?? text)}
                    onBlur={() => blurChange.blur(commit())}
                    className="app-richtext w-full px-2.5 py-2 text-sm outline-none min-h-[6rem] overflow-auto text-[var(--text-primary)] bfa-input_richtext__editor"
                />
                {/* The markdown is what the form submits; the box above is only
                    how it is typed. Hidden rather than absent so a plain form
                    POST and any test reading by name still find the value. */}
                <input type="hidden" name={name} value={text} readOnly />
            </div>
        </Field>
    );
}
