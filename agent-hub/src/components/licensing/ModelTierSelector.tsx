import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { TIER_META, customTierMeta, configuredTierKeys, tierCatalogId, tierDesc, TierMeta } from './tierMeta';
import AppEmoji from '../icons/AppEmoji';
import useTranslation, { TranslateParams } from '../../hooks/useTranslation';
import type { ModelTierMap } from '../../api/queries/modelTiers';

/**
 * A choice of another kind in the same picker, set apart from the tiers by a divider (the App
 * Studio assistant's "Team": who does the work, beside how much thinking goes into it). The
 * caller owns it: its words are already in the person's language, and choosing it is the caller's
 * to remember. While it is `selected` the trigger shows it in place of the tier.
 */
export interface ExtraTierOption {
    id: string;
    label: string;
    description: string;
    Icon: React.ComponentType<{ className?: string }>;
    selected: boolean;
    disabled?: boolean;
    onSelect: () => void;
}

interface ModelTierSelectorProps {
    tiers?: ModelTierMap;
    value?: string;
    onChange?: (key: string) => void;
    dropDirection?: 'up' | 'down';
    variant?: string;
    portal?: boolean;
    extraOption?: ExtraTierOption | null;
}

interface PanelPosition {
    left: number;
    top?: number;
    bottom?: number;
}

const PANEL_MIN_WIDTH = 240;

/**
 * `portal` renders the dropdown into document.body at a fixed position anchored
 * to the trigger. Use it inside a SCROLLING/clipping container (e.g. the App
 * Studio inspector), where an absolutely-positioned panel is cut off by the
 * ancestor's overflow. Off by default — every existing call site keeps its
 * current absolute behaviour.
 */
const ModelTierSelector = ({ tiers = {}, value = 'fast', onChange, dropDirection = 'up', variant = 'default', portal = false, extraOption = null }: ModelTierSelectorProps) => {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<PanelPosition | null>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (ref.current && ref.current.contains(e.target as Node)) return;
            // The portalled panel lives outside `ref` — without this it would
            // unmount on mousedown and swallow the option's click.
            if (panelRef.current && panelRef.current.contains(e.target as Node)) return;
            setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    // Anchor the portalled panel to the trigger; follow scroll/resize.
    useLayoutEffect(() => {
        if (!portal || !open || !ref.current) return undefined;
        const update = () => {
            const r = (ref.current as HTMLDivElement).getBoundingClientRect();
            const width = panelRef.current?.offsetWidth || PANEL_MIN_WIDTH;
            // Right-align to the trigger, then CLAMP into the viewport: a
            // trigger near the left edge (the AI builder composer) would
            // otherwise push a right-aligned panel off-screen.
            const left = Math.min(
                Math.max(8, r.right - width),
                Math.max(8, window.innerWidth - width - 8),
            );
            const next: PanelPosition = { left };
            if (dropDirection === 'down') next.top = r.bottom + 6;
            else next.bottom = Math.max(8, window.innerHeight - r.top + 6);
            setPos(next);
        };
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
        };
    }, [portal, open, dropDirection]);

    // Ordered, configured-only tier keys (auto, fast, standard/Flow, swarm,
    // thinking, writer, pro, then custom). Shared with the AI-step settings
    // picker via configuredTierKeys so every tier list stays identical.
    const tierKeys = configuredTierKeys(tiers);

    const currentMeta = TIER_META[value]
        || (value && value.startsWith('custom:') ? customTierMeta(value, tiers[value]) : null)
        || TIER_META.fast;

    // While the entry of another kind is chosen, no tier shows as the chosen one.
    const chosenTier = extraOption?.selected ? null : value;

    // Portalled panels escape the ancestor's overflow; inline ones stay put.
    const renderPanel = (el: React.ReactElement) => (portal ? createPortal(el, document.body) : el);

    return (
        <div ref={ref} className="[position:relative] [display:inline-block]" data-testid="model-tier-selector">
            {/* Compact pill trigger. Borderless on hover/open — looks like an
                interactive pill rather than a form control. */}
            <ModelTierSelectorSection
                setOpen={setOpen} open={open} variant={variant} t={t}
                currentMeta={extraOption?.selected ? { ...currentMeta, label: extraOption.label, Icon: extraOption.Icon, iconSrc: undefined } as TierMeta : currentMeta}
                value={extraOption?.selected ? extraOption.id : value}
            />

            {/* Dropdown panel — inner padding so the rounded hover bg paints
                fully inside the panel's rounded corners, and a single,
                quietly-strong selected state (no double-indicator). */}
            {open && (!portal || pos) && renderPanel(
                <div
                    ref={panelRef}
                    className={portal ? 'model-tier-panel' : 'model-tier-panel absolute'}
                    data-surface="opaque"
                    role="listbox"
                    style={{
                        ...(portal
                            ? { position: 'fixed', ...pos, zIndex: 1000 }
                            : {
                                position: 'absolute',
                                ...(dropDirection === 'down'
                                    ? { top: 'calc(100% + 6px)' }
                                    : { bottom: 'calc(100% + 6px)' }),
                                right: 0, zIndex: 100,
                            }),
                        minWidth: `${PANEL_MIN_WIDTH}px`,
                        maxWidth: 'calc(100vw - 16px)', // never wider than the viewport
                        border: '1px solid var(--border-default)',
                        borderRadius: '14px',
                        padding: '6px',
                        boxShadow: 'var(--shadow-popover, 0 12px 36px rgba(15,23,42,0.18))',
                        overflow: 'hidden',
                        animation: 'modelTierPanelIn 140ms cubic-bezier(0.22, 1, 0.36, 1) both',
                        transformOrigin: dropDirection === 'down' ? 'top right' : 'bottom right',
                    }}
                >
                    {tierKeys.map(key => {
                        const tierConfig = tiers[key] || {};
                        const meta = TIER_META[key] || (key.startsWith('custom:') ? customTierMeta(key, tierConfig) : null);
                        if (!meta) return null;
                        const isSelected = chosenTier === key;
                        // A standard tier must have a configured modelId; auto is always valid;
                        // a custom tier is only included in the server payload when permitted, so show it.
                        const isConfigured = key === 'auto' || key.startsWith('custom:') || !!tierConfig.modelId;

                        // Hide unconfigured tiers entirely
                        if (!isConfigured) return null;

                        return (
                            <button
                                type="button"
                                key={key}
                                onClick={() => { onChange?.(key); setOpen(false); }}
                                data-testid={`model-tier-${key}`}
                                role="option"
                                aria-selected={isSelected}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: '10px',
                                    width: '100%', padding: '8px 10px',
                                    background: isSelected ? 'var(--bg-tertiary)' : 'transparent',
                                    borderRadius: '9px',
                                    border: 'none', cursor: 'pointer',
                                    color: 'var(--text-primary)',
                                    textAlign: 'left',
                                    transition: 'background 0.12s ease',
                                }}
                                onMouseEnter={e => { if (!isSelected) e.currentTarget.style.background = 'var(--bg-tertiary)'; }}
                                onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = 'transparent'; }}
                            >
                                {/* Icon in a soft tinted square — gives the popover a tactile,
                                    iOS-style rhythm and lets the accent show through on the
                                    selected row without painting a hard border. */}
                                <span
                                    aria-hidden="true"
                                    className={`[width:28px] [height:28px] [border-radius:7px] [display:inline-flex] [align-items:center] [justify-content:center] [flex-shrink:0] [transition:background_0.12s_ease] ${isSelected ? '[background:color-mix(in_srgb,_var(--accent-primary)_16%,_transparent)]' : '[background:var(--bg-secondary)]'}`}
                                >
                                    {meta.iconSrc ? (
                                        <img src={meta.iconSrc} alt="" className="w-[16px] h-[16px] [object-fit:contain]" />
                                    ) : meta.Icon ? (
                                        <meta.Icon
                                            className="w-4 h-4"
                                            style={{ color: isSelected ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
                                        />
                                    ) : (
                                        <AppEmoji id={tierCatalogId(key)} default={meta.emoji} />
                                    )}
                                </span>
                                <div className="[flex:1] min-w-[0]">
                                    <div className="[font-size:13px] [font-weight:600] [color:var(--text-primary)] [line-height:1.25] [display:flex] [align-items:center] [gap:6px]">
                                        <span>{t(`tier.${key}`, meta.label)}</span>
                                        {meta.beta && (
                                            <span
                                                className="text-[9px] px-1 py-px rounded font-medium flex-shrink-0 [background:color-mix(in_srgb,var(--accent-primary)_12%,transparent)] [color:var(--accent-primary)]!"
                                            >
                                                {t('chat.composer.beta_badge', 'beta')}
                                            </span>
                                        )}
                                    </div>
                                    <div className="[font-size:11.5px] [color:var(--text-muted)] [line-height:1.3] [margin-top:1px]">
                                        {tierDesc(t, key, meta)}
                                    </div>
                                </div>
                                {isSelected && (
                                    <svg
                                        width="16" height="16" viewBox="0 0 16 16" fill="none"
                                        className="[flex-shrink:0] [color:var(--accent-primary)]"
                                        aria-hidden="true"
                                    >
                                        <path d="M4 8L7 11L12 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                )}
                            </button>
                        );
                    })}
                    {extraOption ? <ExtraOption option={extraOption} close={() => setOpen(false)} /> : null}
                </div>
            )}
        </div>
    );
};

export default ModelTierSelector;

/** The entry of another kind, under a divider: the same row as a tier (icon, name, one line of what it is, a check when chosen). */
function ExtraOption({ option, close }: { option: ExtraTierOption; close: () => void }) {
    return (
        <>
            <div role="separator" className="mx-1 my-1.5 border-t border-[var(--border-default)]" />
            <button
                type="button"
                onClick={() => { option.onSelect(); close(); }}
                disabled={option.disabled}
                data-testid={`model-tier-${option.id}`}
                role="option"
                aria-selected={option.selected}
                className={`flex w-full cursor-pointer items-center gap-[10px] rounded-[9px] border-none px-[10px] py-2 text-left text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent ${option.selected ? 'bg-[var(--bg-tertiary)]' : 'bg-transparent'}`}
            >
                <span
                    aria-hidden="true"
                    className={`inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] ${option.selected ? 'bg-[color-mix(in_srgb,_var(--accent-primary)_16%,_transparent)]' : 'bg-[var(--bg-secondary)]'}`}
                >
                    <option.Icon className={`h-4 w-4 ${option.selected ? 'text-[var(--accent-primary)]' : 'text-[var(--text-secondary)]'}`} />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold leading-tight text-[var(--text-primary)]">{option.label}</span>
                    <span className="mt-px block text-[11.5px] leading-snug text-[var(--text-muted)]">{option.description}</span>
                </span>
                {option.selected && (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true">
                        <path d="M4 8L7 11L12 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                )}
            </button>
        </>
    );
}

function ModelTierSelectorSection({ setOpen, open, variant, t, currentMeta, value }: { setOpen: React.Dispatch<React.SetStateAction<boolean>>; open: boolean; variant: string; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; currentMeta: TierMeta; value: string; }) {
    return <button
        type="button"
        onClick={() => setOpen(!open)}
        className="model-tier-trigger"
        data-open={open ? '1' : '0'}
        style={{
            display: 'inline-flex', alignItems: 'center', gap: '7px',
            padding: '6px 10px 6px 12px', borderRadius: '9999px',
            background: variant === 'input' ? 'var(--bg-secondary)' : 'var(--bg-card, #fff)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)', cursor: 'pointer',
            fontSize: '12px', fontWeight: 500,
            transition: 'background 0.15s, border-color 0.15s, box-shadow 0.15s',
            whiteSpace: 'nowrap',
            boxShadow: open ? 'var(--shadow-sm)' : 'none',
        }}
        title={t('tier.select_model_tier', 'Select model tier')}
        data-testid="model-tier-trigger"
    >
        {currentMeta.iconSrc ? (
            <img src={currentMeta.iconSrc} alt="" className="w-4 h-4 object-contain" />
        ) : currentMeta.Icon ? (
            <currentMeta.Icon className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
        ) : (
            <AppEmoji id={tierCatalogId(value)} default={currentMeta.emoji} />
        )}
        <span>{t(`tier.${value}`, currentMeta.label)}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none"
            className={`[opacity:0.55] [transition:transform_0.18s_ease] ${open ? '[transform:rotate(180deg)]' : '[transform:rotate(0deg)]'}`}>
            <path d="M2 4L5 7L8 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    </button>;
}
