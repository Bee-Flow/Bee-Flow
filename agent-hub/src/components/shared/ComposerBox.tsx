/**
 * The box every composer sits in, and the chat's own composer box built on it.
 *
 * `ComposerShell` is the frame: the `chat-composer` card (fill and shadow per
 * theme), the rounded corners and the `COMPOSER_FRAME` line. The chat composer, the
 * project team chat, its thread and the "start a conversation" form share it, so
 * the four read as one control.
 *
 * `ComposerBox` (the default export) is the chat's composer: a `role="form"` DIV
 * rather than a <form>, deliberately. Enter is handled by the textarea
 * (`handleKeyDown`) and a real form would also submit on Enter from any other
 * field inside it, which is how the attachment picker once sent an empty message.
 *
 * The top corners square off when something is stacked above it (a thread
 * banner, attachments, active skill chips) so the two read as one panel rather
 * than two lids; that is why those four values are passed in rather than a single
 * flag: the condition stays where it can be read.
 *
 * The toolbar row is `justify-between` with exactly TWO children, `tools` and
 * `actions`. A third would be pushed to the middle of the composer, which is
 * where the apps picker ended up floating once Cowork mode added the schedule
 * chips, so both sides arrive as one node each.
 */
import { CHAT_FILE_ACCEPT } from './composerAccept';
import React from 'react';

import useTranslation from '../../hooks/useTranslation';

export interface ComposerShellProps {
    /** Smaller radius and a hairline border. */
    compact?: boolean;
    /** Squares the top corners: something is stacked right above. */
    squareTop?: boolean;
    isDragOver?: boolean;
    label: string;
    testId?: string;
    className?: string;
    children: React.ReactNode;
    [attr: string]: unknown;
}

/**
 * The line around every composer box (the chat's home and conversation, the narrow layout under the file panel, the
 * project and Cowork boxes): a 1px hairline in the theme's border colour. A click into the box leaves it as it is (no
 * focus mark after a mouse click); someone who moved there with the keyboard (utils/inputModality) sees it turn to the
 * subtle text colour while anything in the box has the focus. No ring, no offset: the darker line is the focus mark. The subtle text colour
 * keeps 3:1 or more against both the resting line and the box's fill in Light, Dark and the colour themes; the
 * kit's strong border colour (what the search field turns to) stays under 2:1 against the hairline.
 */
export const COMPOSER_FRAME = 'border border-[var(--ui-border)] in-data-[input=keyboard]:focus-within:border-[var(--ui-text-subtle)]';

export function ComposerShell({ compact = false, squareTop = false, isDragOver = false, label, testId = 'composer-box', className = '', children, ...rest }: ComposerShellProps) {
    return (
        <div role="form" aria-label={label} data-testid={testId} data-composer-shell="" {...rest}
            className={`chat-composer ${COMPOSER_FRAME} relative flex flex-col ${compact ? 'rounded-xl' : 'rounded-3xl'} ${squareTop ? 'rounded-t-none' : ''} ${isDragOver ? 'ring-2 ring-[var(--accent-primary)]' : ''} ${className}`}>
            {children}
        </div>
    );
}

interface ComposerBoxProps {
    compact?: boolean;
    isMobile?: boolean;
    activeThreadParent?: unknown;
    attachments: unknown[];
    activeSkillIds: unknown[];
    agentAttachedSkillIds: unknown[];
    isDragOver?: boolean;
    fileInputRef: React.Ref<HTMLInputElement>;
    handleFileSelect: React.ChangeEventHandler<HTMLInputElement>;
    textareaRef: React.Ref<HTMLTextAreaElement>;
    input: string;
    setInput: (value: string) => void;
    handleKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement>;
    handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement>;
    composerPlaceholder?: string;
    tools: React.ReactNode;
    actions: React.ReactNode;
    /** Told the text and where the caret is after every change (the `@` menu follows the word being typed). */
    onCaret?: (value: string, caret: number) => void;
    /** More for the text box: what a menu hanging off it needs (onSelect, onBlur, the aria of a combobox). */
    textareaProps?: React.TextareaHTMLAttributes<HTMLTextAreaElement>;
    /** A menu that hangs above the text box (the `@` menu). */
    overlay?: React.ReactNode;
    /** The form's own name, where the box is not the chat with Bee ("Message the team"). */
    label?: string;
    /** The text box's own name there ("Message"). */
    textareaLabel?: string;
}

const ComposerBox = ({
    compact,
    isMobile,
    activeThreadParent,
    attachments,
    activeSkillIds,
    agentAttachedSkillIds,
    isDragOver,
    fileInputRef,
    handleFileSelect,
    textareaRef,
    input,
    setInput,
    handleKeyDown,
    handlePaste,
    composerPlaceholder,
    tools,
    actions,
    onCaret,
    textareaProps,
    overlay,
    label,
    textareaLabel,
}: ComposerBoxProps) => {
    const { t } = useTranslation();

    return (
        <ComposerShell
            compact={compact}
            squareTop={!!(activeThreadParent || attachments.length > 0 || activeSkillIds.length > 0 || agentAttachedSkillIds.length > 0)}
            isDragOver={isDragOver}
            label={label || t('chat.composer.form_label', 'Chat message input')}
            testId="chat-input-form" data-cowork-mode="chat" data-tour="chat-composer">

            {/* Hidden file input */}
            <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileSelect}
                multiple
                accept={CHAT_FILE_ACCEPT}
                className="hidden"
                aria-label={t('chat.composer.upload_input_label', 'Upload file attachment')}
                data-testid="file-upload"
            />

            {overlay}

            {/* Textarea Row */}
            <div className={`${compact ? 'px-3' : isMobile ? 'px-3' : 'px-5'} ${compact ? 'pt-2 pb-0.5' : 'pt-3.5 pb-1'}`}>
                <textarea
                    ref={textareaRef}
                    id="chat-message-input"
                    name="message"
                    value={input}
                    {...textareaProps}
                    onChange={(e) => { setInput(e.target.value); onCaret?.(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    placeholder={composerPlaceholder}
                    aria-label={textareaLabel || t('chat.composer.textarea_label', 'Chat message')}
                    data-testid="chat-message-input"
                    rows={1}
                    className={`w-full max-h-[180px] bg-transparent border-none focus:ring-0 text-[var(--text-primary)] placeholder-[var(--text-muted)] resize-none outline-none ${compact ? 'py-1 text-[13.5px] leading-snug' : 'py-1.5 text-[16px] leading-6'}`}
                />
            </div>

            {/* Toolbar Row. ONE left-hand group (the "+" menu and the pills) and
                the send cluster opposite: a third child would float in the middle. */}
            <div className={`flex items-center justify-between gap-2 ${compact ? 'px-2 pb-2' : 'px-3 pb-3'}`} data-composer-toolbar>
                {tools}

                {actions}
            </div>
        </ComposerShell>
    );
};

export default ComposerBox;
