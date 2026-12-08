/**
 * The Hive Mind of a swarm run: a per-conversation shared bag of structured
 * findings, persisted in `direct_conversations.meta_json.hiveMind`. Researcher
 * workers' summaries land in it; the synthesiser reads them all
 * (./swarmRuntime.js).
 *
 *   emptyHiveMind()                                        a new, empty bag
 *   appendHiveMindEntry(hive, entry)                       add one finding (missing fields get defaults)
 *   renderHiveMindForPrompt(hive, { excludeByWorker })     the bag as a worker's prompt block
 */

export interface HiveEntry { at: number; byWorker: string; kind: string; title: string; body: string }
export interface HiveMind { entries: HiveEntry[]; updatedAt: number | null }

export function emptyHiveMind(): HiveMind {
    return { entries: [], updatedAt: null };
}

export function appendHiveMindEntry(hive: HiveMind | null | undefined, entry: Partial<HiveEntry> | null | undefined): HiveMind | null | undefined {
    if (!hive || !entry) return hive;
    hive.entries.push({
        at: Date.now(),
        byWorker: entry.byWorker || 'system',
        kind: entry.kind || 'note',
        title: entry.title || '',
        body: entry.body || '',
    });
    hive.updatedAt = Date.now();
    return hive;
}

export function renderHiveMindForPrompt(hive: HiveMind | null | undefined, { excludeByWorker = null }: { excludeByWorker?: string | null } = {}): string {
    if (!hive || !Array.isArray(hive.entries) || hive.entries.length === 0) {
        return '(empty — you are the first worker to write to it)';
    }
    return hive.entries
        .filter(e => excludeByWorker == null || e.byWorker !== excludeByWorker)
        .map((e, i) => {
            const head = `## [${i + 1}] ${e.title || e.kind} — by ${e.byWorker}`;
            return `${head}\n${e.body}`;
        })
        .join('\n\n');
}
