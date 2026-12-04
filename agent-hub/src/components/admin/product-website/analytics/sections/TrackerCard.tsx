import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD } from '@/ui/cx';
import { Switch, TextField } from '@/ui/fields';
import { Card } from '../AsyncCard';
import { HINT } from '../text';
import type { TrackerSettings, FieldProps, ToggleProps } from './SettingsSection.types';

/**
 * Tracker options mirrored onto the public <script> tag.
 *
 * Notably absent: a switch for web vitals. They are cookieless browser timings
 * riding along with a pageview already being sent under the same consent
 * decision — and making them optional is exactly how they ended up switched off
 * and unnoticed for the entire life of the feature.
 */
export function TrackerCard({ tracker, onChange }: { tracker: TrackerSettings; onChange: (k: string, v: string | boolean) => void; onSave?: () => Promise<void>; saving?: boolean }) {
    const { t } = useTranslation();
    return (
        <Card title={t('cms_site.analytics.settings.tracker_title', 'What the tracker records')}>
            <Field label={t('cms_site.analytics.settings.env_tag', 'Environment tag')} hint={t('cms_site.analytics.settings.env_tag_hint', 'Optional label attached to every event, so you can tell staging from production in the same Umami instance.')}>
                <TextField value={tracker.tag || ''} onChange={(e) => onChange('tag', e.target.value)}
                    placeholder={t('cms_site.analytics.settings.env_tag_ph', 'production')} />
            </Field>
            <Field label={t('cms_site.analytics.settings.domains', 'Only track these domains')} hint={t('cms_site.analytics.settings.domains_hint', 'Comma-separated hostnames. Leave blank to track wherever the site is served. Useful to stop a staging copy polluting your numbers.')}>
                <TextField value={tracker.domains || ''} onChange={(e) => onChange('domains', e.target.value)}
                    placeholder={t('cms_site.analytics.settings.domains_ph', 'www.example.com, example.com')} />
            </Field>
            <Toggle label={t('cms_site.analytics.settings.hash', 'Drop #anchors from URLs')}
                hint={t('cms_site.analytics.settings.hash_hint', 'On by default — otherwise /pricing#plans and /pricing count as two different pages.')}
                checked={tracker.excludeHash !== false} onChange={(v) => onChange('excludeHash', v)} />
            <Toggle label={t('cms_site.analytics.settings.search', 'Drop ?query strings from URLs')}
                hint={t('cms_site.analytics.settings.search_hint', 'Stronger privacy and tidier reports, but you lose UTM campaign attribution. Off by default for that reason.')}
                checked={!!tracker.excludeSearch} onChange={(v) => onChange('excludeSearch', v)} />
            <Toggle label={t('cms_site.analytics.settings.dnt', 'Honour Do Not Track')}
                hint={t('cms_site.analytics.settings.dnt_hint', 'Skip visitors whose browser sends a DNT header. They then appear nowhere in your numbers.')}
                checked={!!tracker.doNotTrack} onChange={(v) => onChange('doNotTrack', v)} />
            <p className={HINT}>
                {t('cms_site.analytics.settings.tracker_note', "Saved with the button above. Changes apply on a visitor's next page load — no republish needed. Core Web Vitals are always collected: they are browser timings only, carried by the same request as the pageview.")}
            </p>
        </Card>
    );
}

/** A form field: its label (14 px medium) holds the control, so a click on the label focuses it; the hint under it. */
export function Field({ label, hint, children }: FieldProps) {
    return (
        <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1.5">
                <span className={labelClass}>{label}</span>
                {children}
            </label>
            {hint && <p className={HINT}>{hint}</p>}
        </div>
    );
}

/** An on/off setting: the label and its hint on the left, the switch (named by the label) on the right. */
export function Toggle({ label, hint, checked, onChange }: ToggleProps) {
    const labelId = useId();
    return (
        <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
                <div id={labelId} className={labelClass}>{label}</div>
                {hint && <p className={HINT}>{hint}</p>}
            </div>
            <Switch checked={checked} onChange={onChange} aria-labelledby={labelId} />
        </div>
    );
}

/** The label of a field or a group of choices: 14 px medium in the ink. */
export const labelClass = cx('font-medium text-[var(--ui-text)]', TEXT_MD);
