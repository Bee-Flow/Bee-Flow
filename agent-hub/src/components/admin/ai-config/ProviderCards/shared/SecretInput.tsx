// Masked secret input with a show/hide eye button, shared by the provider
// API-key panes, the Azure form and RerankerConfig. Visibility state is
// internal by default; pass `show` + `onToggleShow` to control it from the
// parent (to re-mask the field after a successful save, as ApiKeyDetail does).
//
// `onChange` receives the raw string value (not the event); `onEnter`
// (optional) runs on the Enter key for save-on-Enter panes.

import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { useTranslation } from '@/hooks/useTranslation';

interface SecretInputProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    onEnter?: () => void;
    show?: boolean;
    onToggleShow?: (show: boolean) => void;
    className?: string;
}

const SecretInput = ({ value, onChange, placeholder, onEnter, show, onToggleShow, className = 'relative flex-1' }: SecretInputProps) => {
    const { t } = useTranslation();
    const [internalShow, setInternalShow] = useState(false);
    const isControlled = show !== undefined;
    const visible = isControlled ? show : internalShow;
    // The eye button's name: what a click does to the field.
    // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- translation keys of a button label, not a secret
    const toggleLabel = visible ? t('ai_model_setup.secret_hide', 'Hide') : t('ai_model_setup.secret_show', 'Show');

    const toggleShow = () => {
        if (isControlled) onToggleShow?.(!visible);
        else setInternalShow(v => !v);
    };

    return (
        <div className={className}>
            <TextField
                type={visible ? 'text' : 'password'}
                value={value}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
                placeholder={placeholder}
                className="w-full pr-10"
                onKeyDown={onEnter ? ((e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && onEnter()) : undefined}
            />
            <span className="absolute right-1 top-1/2 -translate-y-1/2">
                <IconButton icon={visible ? EyeOff : Eye} size="sm" label={toggleLabel} onClick={toggleShow} />
            </span>
        </div>
    );
};

export default SecretInput;
