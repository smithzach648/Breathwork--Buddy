import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const living = name => 'living-substrate.' + name;
const levels = { bed: .35, voice: .40, note: 1, signal: 1 };
const guided = { prepGuidance: 'guided', journeyGuidance: 'guided', affirmationMode: 'collection', prepSignals: true, register: 'poetic' };
const preferred = 'warmth-returns';

export async function checkLivingNative({ scratch, run, programFor, rate, options, result }) {
    const manifest = JSON.parse(await readFile(join(scratch, 'combined-pack/manifest.json'), 'utf8'));
    const cursors = new Map();
    async function snapshot(id, second) {
        const sealed = programFor(id);
        const frame = Math.round(second * rate);
        let cursor = cursors.get(id);
        if (!cursor || cursor.frame > frame) {
            cursor = { frame: 0, renderer: createCheckedRenderer(await verifyLaunch(sealed), 'integrated') };
            cursors.set(id, cursor);
        }
        const l = new Float32Array(8192), r = l.slice();
        while (cursor.frame < frame) {
            const size = Math.min(frame - cursor.frame, l.length);
            cursor.renderer(l.subarray(0,size),r.subarray(0,size));
            cursor.frame += size;
        }
        return cursor.renderer.checkpoint(sealed.program_sha256);
    }
    const comparison = process.env.BBW_LIVING_CAPTURE === 'comparison';
    const timing = process.env.BBW_LIVING_CAPTURE === 'timing';
    const cfg = comparison || timing ? [
        ['opening', preferred, 6, 'ecb-guide'],
        ['after-dwell', 'space-between', 2280, 'ls.space-between.21.433'],
        ['quiet-return', 'space-between', 2761, 'ls.return'],
    ] : [
        ['opening',preferred,6,'ecb-guide'],
        ['body',preferred,145,'body-cue-1'],
        ['tuning-before-quiet',preferred,426,'tuning-guide'],
        ['resonant-field',preferred,576,'space-guide'],
        ['affirmation',preferred,732,'affirmation-guide'],
        ['four-still-winds',preferred,947,'ls.warmth-returns.10.0'],
        ['protected-four-winds',preferred,1050,undefined,{ control:'pause', controlAfter:1.5 }],
        ['remembrance',preferred,1081,'ls.warmth-returns.10.134',{control:'pause',controlAfter:1}],
        ['warmth-return',preferred,1321,'ls.return'],
        ['hums-plain','beneath-the-noise',1222,'ls.beneath-the-noise.12.0',{ choices:{register:'plain'} }],
        ['hums-poetic','beneath-the-noise',1222,'ls.beneath-the-noise.12.0'],
        ['stillpoint-familiar','stillpoint',1129,'ls.stillpoint.10.182',{choices:{journeyGuidance:'familiar',prepGuidance:'independent',affirmationMode:'silent',prepSignals:false}}],
        ['stillpoint-independent','stillpoint',1129,undefined,{choices:{journeyGuidance:'off',prepGuidance:'independent',affirmationMode:'personal',prepSignals:false}}],
        ['seed-incubation','seed',1462,'ls.seed.15.0'],
        ['fusion','fracture-and-fusion',1295,'ls.fracture-and-fusion.15.0'],
        ['space-intention-familiar','space-between',1217,'ls.space-between.12.0',{choices:{journeyGuidance:'familiar'}}],
        ['space-coinviduation','space-between',1512,'ls.space-between.15.0'],
        ['space-third-pattern','space-between',1847,'ls.space-between.21.0'],
        ['space-separation','space-between',2280,'ls.space-between.21.433'],
    ];
    for (const [tag, name, onset, reservation, variants = {}] of cfg) {
        const id = living(name);
        const { choices, ...controls } = variants;
        const independent = { ...guided, ...choices };
        const checkpoint = await snapshot(id, tag === 'opening' ? 0 : onset - 2.5);
        const form = reservation === 'affirmation-guide' ? 'collection' : onset < 900 ? independent.prepGuidance :
            independent.journeyGuidance === 'familiar' ? 'familiar' : independent.register === 'poetic' ? 'poetic' : 'guided';
        const breath = onset < 900 && reservation !== 'affirmation-guide' ? 'natural' : '*';
        const binding = reservation && manifest.bindings[[id, breath, form, reservation].join('|')];
        if (reservation) assert(binding, reservation);
        const decoded = binding && manifest.assets[binding.recordingKey].native[rate];
        const pauseMidpoint = tag === 'affirmation' &&
            Math.round((decoded.speechIntervals[0][1] + decoded.speechIntervals[1][0]) / 2);
        const end = Math.round((onset + (tag === 'opening' ? 4.6 : 7.9)) * rate);
        const comparisons = timing ? [[.40, .35,1],[1,1,2]] : comparison ?
            [[.38,.35,1],[.40,.35,1],[.45,.35,1],...(tag==='opening' ? [[.40,.20,1],[.40,.65,1]] : [])] : [[.40,.35,1]];
        for (const [voice, bed, repeat] of comparisons) {
            const label = 'living-' + tag + (comparison || timing ? '-voice-' + voice + '-bed-' + bed : '') + (timing ? '-timing-' + repeat : '');
            let row;
            for (let attempt = 0; attempt < 3; attempt++) {
                const attemptName = attempt === 0 ? label : label + '-repeat-' + attempt;
                try {
                    row = await run(attemptName, { id, stopAt: end, seconds: 16, checkpoint, options: { ...options, breath:'natural' },
                        independent, preRoll:true, realElder:true, ...controls, levels:{ ...levels, bed, voice },
                        auditLevelsAt: pauseMidpoint && pauseMidpoint / rate < 7.9 ? [onset*rate + pauseMidpoint] : [],
                        measureOnly:timing, timed:timing, profileKernel:timing });
                    if (timing && !passesTiming(row.timing)) {
                        row.timingRejected = 'Callback or timing clock gate';
                        row = undefined;
                        continue;
                    }
                    break;
                } catch (error) {
                    const rejected = result.combined.at(-1);
                    if (rejected?.name !== attemptName || !rejected.gaps) throw error;
                    rejected.rejected = String(error);
                    row = undefined;
                }
            }
            assert(row, 'No accepted capture for ' + label);
            row.selection = { bed, voice, master:1, ...independent };
            if (binding) {
                assert(row.usedAssets.includes(binding.recordingKey));
                if (!timing) {
                    assert.equal(row.first[0],onset*rate + decoded.firstNonzero);
                    assert.equal(row.firstDucked,onset*rate + decoded.audibleStart);
                }
            } else {
                assert.equal(row.first[0],-1);
                assert.equal(row.firstDucked,-1);
            }
        }
    }
    if (!comparison && !timing) {
        const plain = result.combined.find(row => row.name === 'living-hums-plain' && row.rate===rate);
        const poetic = result.combined.find(row => row.name === 'living-hums-poetic' && row.rate===rate);
        assert.equal(plain.rawSha256, poetic.rawSha256);
        assert.notDeepEqual(plain.usedAssets, poetic.usedAssets);
    }
}

function passesTiming(timing) {
    return timing.p95 <= timing.quantum * .5 && timing.p99 <= timing.quantum * .75 && timing.zero < timing.count * .02;
}
