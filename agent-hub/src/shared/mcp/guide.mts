/** The guide receives a question, a setup stage and aggregate counts only.
 * Never extend this with the draft, a user URL, group names or credentials. */
export const GUIDE_TOPICS = ['choose', 'connect', 'key', 'tools', 'access', 'problem', 'use', 'apps'] as const;
export type GuideTopic = (typeof GUIDE_TOPICS)[number];
export const GUIDE_PROBLEMS = ['sign_in', 'address', 'timeout', 'policy', 'actions', 'other'] as const;
export const QUESTION_LIMIT = 380;
export interface GuideRequest {
    catalogId?: string;
    topic: GuideTopic;
    locale: string;
    question?: string;
    webSearch?: boolean;
    problem?: (typeof GUIDE_PROBLEMS)[number];
    counts?: { read: number; other: number; selected: number; apps: number };
}

export interface GuideReply {
    kind: 'ai' | 'manual' | 'sensitive';
    steps: string[];
    suggestions: string[];
    web: 'off' | 'used' | 'none' | 'unavailable' | 'blocked';
    sources: Array<{ title: string; url: string }>;
}

/** Stop obvious secrets before the request and a second time on the server.
 * An organisation's privacy checks are applied separately to accepted text. */
export function looksSensitive(value: string) {
    return /(?:https?:\/\/|www\.|\S+@\S+|-----BEGIN|[\u0000-\u001f]|(?:gh[pousr]_|github_pat_|sk[-_]|rk_|pk_|ctx7sk-|xox\w-|AKIA|phx_|eyJ)[\w./+=-]{4,}|[\w./+=-]{26,}|(?:bearer|basic)\s+\S+|(?:password|wachtwoord|sleutel|secret|token|key)\s*(?::|=|is\s+(?!(?:expired|invalid|verlopen|ongeldig)[.?!]?(?:\s|$)))\s*\S{4,})/iu.test(value);
}
