import { Ban, Repeat } from 'lucide-react';
import React from 'react';
import { useTranslation } from '../../hooks/useTranslation';

interface PiiActionPickerProps {
    value?: string | null;
    onChange: (value: string) => void;
    tokenizeLabel?: string;
    tokenizeHelp?: string;
    blockLabel?: string;
    blockHelp?: string;
    footnote?: React.ReactNode;
}

/**
 * Two-card picker for the action taken when PII is detected. "Tokenize &
 * round-trip" replaces sensitive values with placeholders before the AI
 * sees them; "Block the message" rejects the turn outright. The emerald
 * border on the active option matches the rest of the privacy UI.
 *
 * Shared between the admin GuardrailsPanel and the personal
 * ConsumerPrivacySection so both stay visually aligned.
 */
function PiiActionPicker({ value, onChange, tokenizeLabel, tokenizeHelp, blockLabel, blockHelp, footnote }: PiiActionPickerProps) {
    const { t } = useTranslation();
    const options = [
        {
            id: 'tokenize',
            label: tokenizeLabel || t('pii.action_tokenize', 'Replace with placeholders'),
            desc: tokenizeHelp || t('pii.action_tokenize_help', 'Bee Flow replaces detected values with labels such as [email_1] before sending the message to the AI. It restores those labels in the reply.'),
            Icon: Repeat,
        },
        {
            id: 'block',
            label: blockLabel || t('pii.action_block', 'Do not send the message'),
            desc: blockHelp || t('pii.action_block_help', 'Bee Flow checks the message on the server. If it finds a selected type of personal data, it stops the message before it reaches the AI model.'),
            Icon: Ban,
        },
    ];

    return (
        <div className="p-4 rounded-xl border bg-[var(--bg-tertiary)] border-[var(--border-subtle)]">
            <label className="text-xs font-medium text-muted block mb-2">{t('privacy.pii_action_picker_label', 'Action on detection')}</label>
            <div className="flex gap-2 flex-wrap">
                {options.map(opt => (
                    <button
                        type="button"
                        aria-pressed={value === opt.id}
                        key={opt.id}
                        onClick={() => onChange(opt.id)}
                        className="flex-1 min-w-[180px] px-3 py-2.5 rounded-lg text-left transition-all"
                        style={{
                            background: value === opt.id ? 'rgba(16,185,129,0.1)' : 'var(--bg-primary)',
                            border: `1.5px solid ${value === opt.id ? '#10B981' : 'var(--border-subtle)'}`,
                        }}
                    >
                        <p className="text-xs font-medium flex items-center gap-1.5" style={{ color: value === opt.id ? '#10B981' : 'var(--text-primary)' }}>
                            <opt.Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{opt.label}</span>
                        </p>
                        <p className="text-[10px] mt-0.5 leading-relaxed text-[var(--text-muted)]">{opt.desc}</p>
                    </button>
                ))}
            </div>
            {footnote && (
                <p className="text-[10px] mt-2 leading-relaxed text-[var(--text-muted)]">{footnote}</p>
            )}
        </div>
    );
}

export default PiiActionPicker;
