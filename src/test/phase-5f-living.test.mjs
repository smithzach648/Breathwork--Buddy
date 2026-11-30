import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { compileAuthored } from '../audio/acoustic/r21/authored/compile';
import { authorizeElderManifest, elderEdition, resolveElderSlots } from '../audio/acoustic/r21/authored/elder-pack';
import { bindIndependent, independentBase, independentDefaults } from '../audio/acoustic/r21/authored/independent';
import { independentMix, orchestrationVersion } from '../audio/acoustic/r21/authored/mix-config';
import { sha256Ascii, sha256NarrationManifest } from '../audio/acoustic/r21/sha256';
import { livingEntries, permitLivingSubstrate } from '../features/living-substrate/catalog';
import { readElderVoice, saveElderVoice } from '../features/focus-practice/elder-preference';
import { FocusHistoryDatabase, focusResult } from '../features/focus-practice/history';

const rate = 48000;
const levels = { bed: .35, voice: .38, note: 1, signal: 1 };
const id = 'living-substrate.space-between';
const sha = value => createHash('sha256').update(value).digest('hex');
const baseSetup = { consent: true, priorComfort: false, breathHoldOptIn: false, observation: 'room', sharedPreparationVoice: false };
const baseOptions = independentDefaults('natural', 'living-substrate');
function request(templateId = id, independent = baseOptions, setup = baseSetup) {
    return { templateId, options: independentBase(independent), bed: levels.bed, mix: independentMix(independent, levels),
        recordEvaluation: false, independent, focus: setup, collection: 'living-substrate' };
}

it('keeps six Living Substrate entries on their sealed program identities and gates only the opt-in exploration and holding choices', () => {
    expect(livingEntries).toHaveLength(6);
    for (const entry of livingEntries) expect(permitLivingSubstrate(request(entry.id), true)).toBe(entry);
    expect(() => permitLivingSubstrate(request(), false)).toThrow(/unavailable/);
    expect(() => permitLivingSubstrate(request(id, baseOptions, { ...baseSetup, consent: false }), true)).toThrow(/choose this exploration/);
    const reflective = 'living-substrate.fracture-and-fusion';
    expect(permitLivingSubstrate(request(reflective, baseOptions, { ...baseSetup, consent: false }),true).route).toEqual([10,15]);
    expect(() => permitLivingSubstrate(request(id, { ...baseOptions, breath: '4-7-8' }), true)).toThrow(/breath hold/);
});

it('uses distinct Poetic slots while retaining the same acoustic program and Familiar placement', async () => {
    const id = 'living-substrate.warmth-returns';
    const prepared = {};
    for (const register of ['plain','poetic']) for (const journeyGuidance of ['guided','familiar','off']) {
        const options = { ...baseOptions, register, journeyGuidance, affirmationMode: 'personal' };
        const compiled = compileAuthored(id, rate, independentBase(options), levels.bed, 1);
        const projected = await bindIndependent(compiled.launch, JSON.parse(compiled.scoreText), options);
        prepared[register + journeyGuidance] = { score: projected.score, request: { launch: compiled.launch, independent: projected.descriptor } };
    }
    expect(prepared.plainguided.request.launch.programSha256).toBe(prepared.poeticguided.request.launch.programSha256);
    expect(prepared.plainguided.score.reservations).toEqual(prepared.poeticguided.score.reservations);

    const assets = Object.fromEntries(Array.from({ length: 120 }, (_, i) => ['unused-' + i, {}]));
    const bindings = {};
    for (const [i, form] of ['guided','poetic','familiar'].entries()) {
        for (const [j, slot] of prepared.plainguided.score.reservations.filter(r => r.bus === 'voice').entries()) {
            const recordingKey = 'bbw.elder.authorship.v3.' + String(i * 10 + j).padStart(20, '0');
            delete assets['unused-' + (i * 10 + j)];
            assets[recordingKey] = { file: recordingKey + '.flac', sha256: 'f'.repeat(64), sourceTake:'take',
                originalSha256:'b'.repeat(64), providerPromptSha256:'c'.repeat(64), encodedBytes: 100,
                native: { [rate]: { decodedFrames:rate, channels:1, audibleStart:100, audibleEnd:rate - 100,
                    speechIntervals:[[100,rate-100]], effectTailFrames:0, duckRecoveryFrames:rate * .65 } } };
            bindings[[id,'*',form,slot.id].join('|')] = { recordingKey, form, role: 'journey',
                native: { [rate]: [slot.start_frame,slot.end_frame] } };
        }
    }
    const manifest = { schema: 'bbw.authored-narration-pack/2.2.0', collection: 'combined', version:'2.0.0',
        id:'bbw.authored-collections.elder.preview', narratorIdentity:elderEdition.narratorIdentity, voiceId:elderEdition.voiceId,
        model:'eleven_v4', masteringVersion:elderEdition.masteringVersion, playbackProfile:elderEdition.playbackProfile,
        distributionApproved:false, permission:'approved-for-local-delivery', assets, bindings };
    const raw = JSON.stringify(manifest);
    const accepted = await authorizeElderManifest(raw,sha(raw),sha);
    expect(accepted).toBeDefined();
    expect(await authorizeElderManifest(raw+' ', sha(raw), sha)).toBeUndefined();
    const read = name => {
        const { score, request } = prepared[name];
        return resolveElderSlots(accepted,score,request).map(slot=>slot.recordingKey);
    };
    expect(read('poeticguided')).not.toEqual(read('plainguided'));
    expect(read('poeticfamiliar')).toEqual(read('plainfamiliar'));
    expect(read('poeticoff')).toEqual([]);
});

it('keeps the sealed program digest cap and verifies the larger narration manifest independently', () => {
    const raw = 'a'.repeat(423410);
    expect(() => sha256Ascii(raw)).toThrow(/too large/);
    expect(sha256NarrationManifest(raw)).toBe(sha(raw));
    expect(() => sha256NarrationManifest('a'.repeat(512 * 1024 + 1))).toThrow(/too large/);
});

it('uses the provisional default only when no explicit private voice level was saved', () => {
    localStorage.clear();
    expect(readElderVoice(localStorage,.40)).toBe(.40);
    saveElderVoice(localStorage,.38);
    expect(readElderVoice(localStorage,.40)).toBe(.38);
    saveElderVoice(localStorage,0);
    expect(readElderVoice(localStorage,.40)).toBe(0);
    localStorage.clear();
});

it('writes Living Substrate to the existing authored history schema with the selected options and no personal words', async () => {
    const options = { ...baseOptions, register: 'poetic', journeyGuidance: 'familiar', affirmationMode: 'personal' };
    const compiled = compileAuthored(id, rate, independentBase(options), levels.bed, 1);
    const { descriptor } = await bindIndependent(compiled.launch, JSON.parse(compiled.scoreText), options);
    const row = focusResult('episode','2026-11-28T21:00:00Z',compiled.launch,{ frame:96000,naturalAt:null }, 'ended-early',
        { version:orchestrationVersion, loadedAssets:[], selection:independentMix(options,levels) }, baseSetup, descriptor, [], elderEdition);
    const db = new FocusHistoryDatabase('phase5f-test');
    try {
        await db.save(row);
        await db.save(row);
        expect(await db.sessions.count()).toBe(1);
        const result = await db.sessions.get(row.id);
        expect(result).toMatchObject({ scope:'living-substrate', schema:'bbw.authored-practice-result/4.0.0',
            independent:{ options }, orchestration:{ selection:{levels} } });
        expect(result).not.toHaveProperty('personalText');
    } finally { await db.delete(); }
});
