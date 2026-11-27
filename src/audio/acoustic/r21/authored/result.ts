import Dexie, { type Table } from 'dexie';
import { canonicalJson, type AuthoredLaunch } from './contract';
import type { ClockPosition, Outcome } from './clock';
import type { MixSelection } from './mix-config';
import type { PreparedMix } from './orchestration';

export interface EvaluationMix {
    readonly version: PreparedMix['version'];
    readonly selection: MixSelection;
    readonly loadedAssets: readonly string[];
}

export interface AuthoredResult {
    readonly schema: 'bbw.authored-result/1.0.0' | 'bbw.authored-result/2.0.0';
    readonly scope: 'engineering-evaluation';
    readonly id: string;
    readonly startedAt: string;
    readonly launch: AuthoredLaunch;
    readonly actualFrames: number;
    readonly outcome: Outcome;
    readonly naturalAt: number | null;
    readonly orchestration?: EvaluationMix;
}

export function authoredResult(id: string, startedAt: string, launch: AuthoredLaunch, position: ClockPosition, outcome: Outcome,
    orchestration?: EvaluationMix): AuthoredResult {
    if (!id || !Number.isFinite(Date.parse(startedAt)) || !Number.isSafeInteger(position.frame) ||
        position.frame < 0 || position.frame > launch.frames ||
        (outcome === 'completed' ? position.frame !== launch.frames : !orchestration && position.frame >= launch.frames) ||
        (position.naturalAt !== null && (!Number.isSafeInteger(position.naturalAt) ||
            position.naturalAt < 0 || position.naturalAt > position.frame)))
        throw new RangeError('Invalid authored-session outcome.');
    return Object.freeze({
        schema: orchestration ? 'bbw.authored-result/2.0.0' : 'bbw.authored-result/1.0.0',
        scope: 'engineering-evaluation', id, startedAt, launch,
        actualFrames: position.frame, outcome, naturalAt: position.naturalAt,
        ...(orchestration ? { orchestration } : {}),
    });
}

// Separate database lets the historical app roll back with its original database version.
export class AuthoredEvaluationDatabase extends Dexie {
    results!: Table<AuthoredResult, string>;
    constructor(name = 'breathwork-buddy-authored-evaluation-v1') {
        super(name);
        this.version(1).stores({ results: 'id,startedAt,outcome' });
    }
    save(record: AuthoredResult) {
        return this.transaction('rw', this.results, async () => {
            const existing = await this.results.get(record.id);
            if (!existing) await this.results.add(record);
            else if (canonicalJson(existing) !== canonicalJson(record))
                throw new Error('The evaluation ID already identifies a different outcome.');
        });
    }
}

export async function saveAuthoredEvaluation(record: AuthoredResult) {
    const db = new AuthoredEvaluationDatabase();
    try { await db.save(record); }
    finally { db.close(); }
}
