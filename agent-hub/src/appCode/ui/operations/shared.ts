import { useInsertionEffect } from 'react';
import styles from './operations.css?raw';

export interface OperationProps {
    locale?: string;
    labels?: Record<string, string>;
    /** The native host supplies its own translator. Frames get only their local label overrides. */
    translate?: (key: string, english: string) => string;
    busy?: boolean;
    partial?: boolean;
}

export type Text = (key: string, english: string) => string;
export type Completion = void | boolean | Promise<void | boolean>;
export type Tone = 'blue' | 'teal' | 'amber' | 'red' | 'violet' | 'neutral';

const STYLE_ID = 'bf-operation-styles';
function installStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const element = document.createElement('style');
    element.id = STYLE_ID;
    element.textContent = styles;
    document.head.appendChild(element);
}

function safeLocale(requested: string | undefined) {
    try {
        return Intl.getCanonicalLocales(requested || document.documentElement.lang || 'en')[0] || 'en';
    } catch {
        return 'en';
    }
}

export function useOperations({ locale, translate, labels }: OperationProps) {
    useInsertionEffect(installStyles, []);
    const t: Text = (key, english) => {
        const name = key.slice(key.indexOf('.') + 1);
        if (labels && Object.hasOwn(labels, name) && typeof labels[name] === 'string') return labels[name];
        return translate ? translate(key, english) : english;
    };
    return { t, locale: safeLocale(locale) };
}

export function initials(label: string) {
    return label.trim().split(/\s+/).slice(0, 2).map(s => Array.from(s)[0] || '').join('').toLocaleUpperCase();
}

export function numberOf(value: unknown): number | null {
    if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

export function dayInZone(now: Date, zone?: string): string {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
        const part = (key: string) => parts.find(p => p.type === key)?.value;
        return [part('year'), part('month'), part('day')].join('-');
    } catch {
        return now.toISOString().slice(0, 10);
    }
}

export function dayNumber(iso: string): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const utc = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(utc) && new Date(utc).toISOString().slice(0, 10) === iso ? utc : null;
}

export function addDays(iso: string, offset: number) {
    const utc = dayNumber(iso);
    if (utc == null) return iso;
    return new Date(utc + Math.round(offset) * 86400000).toISOString().slice(0, 10);
}

export function dateLabel(iso: string, locale: string, options: Intl.DateTimeFormatOptions): string {
    const time = dayNumber(iso);
    return time === null ? iso : new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(time);
}
