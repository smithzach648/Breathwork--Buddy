import Dexie, { type Table } from 'dexie';
import { canonicalJson, type AuthoredLaunch } from '../../audio/acoustic/r21/authored/contract';
import { narrator } from '../../audio/acoustic/r21/authored/narration';
import type { ClockPosition, Outcome } from '../../audio/acoustic/r21/authored/clock';
import type { EvaluationMix } from '../../audio/acoustic/r21/authored/result';
import { focusRelease, type FocusSetup } from './catalog';

export interface FocusResult {
    readonly schema: 'bbw.authored-practice-result/1.0.0';
    readonly scope: 'focus-practice';
    readonly id: string;
    readonly startedAt: string;
    readonly catalogVersion: typeof focusRelease;
    readonly launch: AuthoredLaunch;
    readonly narration: {
        readonly intendedNarrator: typeof narrator.identity;
        readonly scriptVersion: null;
        readonly recordingPackVersion: null;
        readonly masteringVersion: null;
        readonly playbackProfile: 'bbw.shared-preparation-playback/1.0.0' | null;
        readonly availability: 'shared-partial' | 'acoustic-only';
    };
    readonly orchestration: EvaluationMix;
    readonly observation: FocusSetup['observation'];
    readonly plannedFrames: number;
    readonly actualFrames: number;
    readonly naturalAt: number | null;
    readonly outcome: Outcome;
}

export function focusResult(id: string, startedAt: string, launch: AuthoredLaunch, position: ClockPosition, outcome: Outcome,
    mix: EvaluationMix, setup: FocusSetup): FocusResult {
    if (launch.collection !== 'focus-practice' || mix.selection.mode !== 'preparation' || !id ||
        !Number.isFinite(Date.parse(startedAt)) || !Number.isSafeInteger(position.frame) ||
        position.frame < 0 || position.frame > launch.frames || (outcome === 'completed' && position.frame !== launch.frames) ||
        (position.naturalAt !== null && (!Number.isSafeInteger(position.naturalAt) || position.naturalAt < 0 || position.naturalAt > position.frame)))
        throw new Error('Invalid Focus Practice result.');
    const partial = mix.loadedAssets.some(asset => asset.startsWith('suite.body.'));
    const { mode, notes, chimes, preparation, levels, sharedPreparationVoice } = mix.selection;
    const { tuning, space } = preparation;
    const { bed, voice, note, signal } = levels;
    return {
        schema: 'bbw.authored-practice-result/1.0.0', scope: 'focus-practice', id, startedAt, catalogVersion: focusRelease, launch,
        narration: { intendedNarrator: narrator.identity, scriptVersion: null, recordingPackVersion: null, masteringVersion: null,
            playbackProfile: partial ? 'bbw.shared-preparation-playback/1.0.0' : null, availability: partial ? 'shared-partial' : 'acoustic-only' },
        orchestration: { version: mix.version, loadedAssets: [...mix.loadedAssets],
            selection: { mode, notes, chimes, preparation: { tuning, space }, levels: { bed, voice, note, signal }, sharedPreparationVoice } },
        observation: setup.observation, plannedFrames: launch.frames, actualFrames: position.frame, naturalAt: position.naturalAt, outcome,
    };
}

export class FocusHistoryDatabase extends Dexie {
    sessions!: Table<FocusResult, string>;
    constructor(name = 'breathwork-buddy-authored-history-v1') {
        super(name);
        this.version(1).stores({ sessions: 'id,startedAt' });
    }
    save(result: FocusResult) {
        return this.transaction('rw', this.sessions, async () => {
            const prior = await this.sessions.get(result.id);
            if (!prior) await this.sessions.add(result);
            else if (canonicalJson(prior) !== canonicalJson(result)) throw new Error('A different session already uses this history ID.');
        });
    }
}

export async function saveFocusResult(result: FocusResult) {
    const db = new FocusHistoryDatabase();
    try { await db.save(result); }
    finally { db.close(); }
}
export async function recentFocusResults() {
    const db = new FocusHistoryDatabase();
    try { return await db.sessions.orderBy('startedAt').reverse().limit(30).toArray(); }
    finally { db.close(); }
}
