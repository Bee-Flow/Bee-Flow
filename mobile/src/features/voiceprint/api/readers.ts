/** Contract readers for the /api/voiceprints/availability payload. */

import { field, nullable, shapeOf } from '@/core/api/contract';

import type { VoiceprintAvailability, VoiceprintMeta } from '../model/types';

const readMeta: (raw: unknown) => VoiceprintMeta | null = nullable(
    shapeOf({
        status: field.strOrNull,
        createdAt: field.strOrNull,
        lastMatchedAt: field.strOrNull,
        errorCode: field.strOrNull,
    }),
);

const readCoverage = shapeOf({ enrolled: field.num(0), members: field.num(0) });
const readLimits = shapeOf({
    minSeconds: field.num(12),
    targetSeconds: field.num(25),
    maxSeconds: field.num(28),
});

export function readAvailability(raw: unknown): VoiceprintAvailability {
    const source = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return {
        available: source.available === true,
        enrolled: source.enrolled === true,
        voiceprint: readMeta(source.voiceprint),
        coverage: readCoverage(source.coverage),
        limits: readLimits(source.limits),
    };
}
