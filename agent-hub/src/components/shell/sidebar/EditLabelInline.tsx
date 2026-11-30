import { X } from 'lucide-react';
import React, { useState, useRef, useEffect } from 'react';
import { isImeEnter } from '@/components/projects/workspace/chat/ime';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface ConvLabel {
    id: string;
    name: string;
    color: string;
}

interface EditLabelInlineProps {
    label: ConvLabel;
    onSave: (id: string, updates: { name: string; color: string }) => void;
    onCancel: () => void;
    t: TranslateFn;
}

/* ─── Inline label editor ─── */
const EditLabelInline = ({ label, onSave, onCancel, t }: EditLabelInlineProps) => {
    const [name, setName] = useState<string>(label.name);
    const [color, setColor] = useState<string>(label.color);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (inputRef.current) { inputRef.current.focus(); inputRef.current.select(); }
    }, []);

    const handleSave = () => {
        const trimmed = name.trim();
        if (trimmed && (trimmed !== label.name || color !== label.color)) {
            onSave(label.id, { name: trimmed, color });
        }
        onCancel();
    };

    return (
        <div className="px-2 py-1.5" onClick={(e: React.MouseEvent<HTMLDivElement>) => e.stopPropagation()}>
            <div className="flex items-center gap-1.5">
                <input
                    type="color"
                    value={color}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setColor(e.target.value)}
                    className="w-6 h-6 rounded cursor-pointer border-0 p-0 bg-transparent [-webkit-appearance:none]"
                    title={t('sidebar.pick_color', 'Pick a color')}
                />
                <input
                    ref={inputRef}
                    value={name}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                        if (isImeEnter(e)) return;
                        if (e.key === 'Enter') handleSave();
                        if (e.key === 'Escape') onCancel();
                    }}
                    className="flex-1 text-[12px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)] rounded px-2 py-1 outline-none focus:border-[var(--accent-primary)] text-[var(--text-primary)] min-w-0"
                />
                <button onClick={handleSave} className="text-[length:var(--ui-text-xs)] px-2 py-0.5 rounded-md bg-[var(--accent-primary)] text-[var(--accent-primary-fg,#fff)] font-medium hover:opacity-90">
                    {t ? t('common.save') : 'Save'}
                </button>
                <button onClick={onCancel} className="text-[length:var(--ui-text-xs)] p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">
                    <X className="w-3.5 h-3.5" />
                </button>
            </div>
        </div>
    );
};

export default EditLabelInline;
