import Dexie, { type Table } from 'dexie';
import { canonicalJson, type AuthoredLaunch } from '../../audio/acoustic/r21/authored/contract';
import type { elderEdition } from '../../audio/acoustic/r21/authored/elder-pack';
import type { RevisedLaunch } from '../../audio/acoustic/r21/authored/revised';
import type { IndependentLaunch } from '../../audio/acoustic/r21/authored/independent';
import { narrator } from '../../audio/acoustic/r21/authored/narration';
import type { ClockPosition, Outcome } from '../../audio/acoustic/r21/authored/clock';
import type { EvaluationMix } from '../../audio/acoustic/r21/authored/result';
import { focusRelease, type FocusSetup } from './catalog';
import { livingCatalogVersion } from '../living-substrate/catalog';

interface LegacyFocusResult {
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

export interface IndependentFocusResult extends Omit<LegacyFocusResult, 'schema'> {
    readonly schema: 'bbw.authored-practice-result/2.0.0';
    readonly independent: IndependentLaunch;
    readonly usedAssets: readonly string[] | null;
}
export interface ElderFocusResult extends Omit<IndependentFocusResult, 'schema'> {
    readonly schema: 'bbw.authored-practice-result/3.0.0';
    readonly elder: typeof elderEdition;
}
export interface LivingSubstrateResult extends Omit<IndependentFocusResult, 'schema' | 'scope' | 'catalogVersion'> {
    readonly schema: 'bbw.authored-practice-result/4.0.0';
    readonly scope: 'living-substrate';
    readonly catalogVersion: typeof livingCatalogVersion;
    readonly elder?: typeof elderEdition;
}
export interface RevisedPracticeResult extends Omit<IndependentFocusResult,'schema'|'scope'|'catalogVersion'> {
    readonly schema:'bbw.authored-practice-result/5.0.0';
    readonly scope:AuthoredLaunch['collection'];
    readonly catalogVersion:typeof livingCatalogVersion | typeof focusRelease;
    readonly revised:RevisedLaunch;
    readonly elder?:typeof elderEdition;
}
export type FocusResult = LegacyFocusResult | IndependentFocusResult | ElderFocusResult | LivingSubstrateResult | RevisedPracticeResult;

export function focusResult(id: string, startedAt: string, launch: AuthoredLaunch, position: ClockPosition, outcome: Outcome,
    mix: EvaluationMix, setup: FocusSetup, independent?: IndependentLaunch, usedAssets?: string[], edition?: typeof elderEdition,revised?:RevisedLaunch): FocusResult {
    const plannedFrames=revised?.totalFrames ?? launch.frames;
    if (revised && (!independent || revised.baseSupplementalSha256!==independent.supplementalSha256 ||
        plannedFrames!==launch.frames+revised.offset)) throw new Error('Invalid revised history provenance.');
    if ((launch.collection !== 'focus-practice' && (launch.collection !== 'living-substrate' || !independent)) || mix.selection.mode !== (independent ? 'independent' : 'preparation') || !id ||
        !Number.isFinite(Date.parse(startedAt)) || !Number.isSafeInteger(position.frame) ||
        position.frame < 0 || position.frame > plannedFrames || (outcome === 'completed' && position.frame !== plannedFrames) ||
        (position.naturalAt !== null && (!Number.isSafeInteger(position.naturalAt) || position.naturalAt < 0 || position.naturalAt > position.frame)))
        throw new Error('Invalid Focus Practice result.');
    const partial = mix.loadedAssets.some(asset => asset.startsWith('suite.body.'));
    const { mode, notes, chimes, preparation, levels, sharedPreparationVoice } = mix.selection;
    const { tuning, space } = preparation;
    const { bed, voice, note, signal } = levels;
    const common: Omit<LegacyFocusResult, 'schema'> = {
        scope: 'focus-practice', id, startedAt, catalogVersion: focusRelease, launch,
        narration: { intendedNarrator: narrator.identity, scriptVersion: null, recordingPackVersion: null, masteringVersion: null,
            playbackProfile: partial ? 'bbw.shared-preparation-playback/1.0.0' : null, availability: partial ? 'shared-partial' : 'acoustic-only' },
        orchestration: { version: mix.version, loadedAssets: [...mix.loadedAssets],
            selection: { mode, notes, chimes, preparation: { tuning, space }, levels: { bed, voice, note, signal },
                ...(sharedPreparationVoice === undefined ? {} : { sharedPreparationVoice }) } },
        observation: setup.observation, plannedFrames, actualFrames: position.frame, naturalAt: position.naturalAt, outcome,
    };
    if (!independent) return { schema: 'bbw.authored-practice-result/1.0.0', ...common };
    if (usedAssets?.some(asset => !mix.loadedAssets.includes(asset))) throw new Error('Unexpected used asset in result.');
    const result = { ...common, independent, usedAssets: usedAssets ? [...usedAssets] : null };
    if (revised) return { ...result,schema:'bbw.authored-practice-result/5.0.0',scope:launch.collection,
        catalogVersion:launch.collection==='living-substrate' ? livingCatalogVersion : focusRelease,
        revised,...(edition ? {elder:edition} : {}) };
    if (launch.collection === 'living-substrate') return { ...result, schema: 'bbw.authored-practice-result/4.0.0',
        scope: launch.collection, catalogVersion: livingCatalogVersion, ...(edition ? { elder: edition } : {}) };
    return edition ? { schema: 'bbw.authored-practice-result/3.0.0', ...result, elder: edition } :
        { schema: 'bbw.authored-practice-result/2.0.0', ...result };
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
