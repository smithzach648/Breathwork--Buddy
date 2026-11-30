import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';
import { createCheckedRenderer, verifyLaunch } from '../src/audio/acoustic/r21/vendor/runtime/checked_renderer.mjs';

const rate = 44100, start = 188 * rate, arrival = 'skip', id = 'settle-into-support';
const target = resolve(process.argv[2] ?? '../tmp/phase-6');
const ffmpeg = resolve('../tmp/phase-5a/tooling/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe');
const bankPath = 'src/audio/acoustic/r21/authored/pacing-samples';
const prior = resolve('../tmp/phase-5f1d');
const sha = data => createHash('sha256').update(data).digest('hex');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const db = value => 10 * Math.log10(Math.max(1e-18, value));
const bank = await json(join(bankPath, 'manifest.json'));
const { programs } = await json('src/audio/acoustic/r21/registry/programs.json');
const digest = programs.find(program => program.id === id).rates[rate].programSha256;
const verified = await verifyLaunch((await json(`src/audio/acoustic/r21/registry/launches-${rate}.json`))[digest]);
const warm = createCheckedRenderer(verified);
const work = [new Float32Array(4096), new Float32Array(4096)];
for (let frame = 0; frame < start; frame += work[0].length)
    warm(...work.map(x => x.subarray(0, Math.min(start - frame, x.length))));
const checkpoint = warm.checkpoint(digest);
const oldPcm = new Map((await json(join(prior, 'revised-browser-notes-decode.json'))).notes.map(note => [note.id, note]));
const decoded = new Map();
await mkdir(join(target,'auditions'),{recursive:true});
const vite = await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]}});
const load = name => vite.ssrLoadModule('/src/audio/acoustic/r21/authored/' + name + '.ts');

function external(args, input) {
    const result = spawnSync(ffmpeg, ['-hide_banner','-nostdin', ...args], { input, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status,0,result.error?.message ?? result.stderr);
    return result.stderr;
}

function peak(bytes, channels) {
    const input = ['-f','f32le','-ar',String(rate),'-ac',String(channels),'-i','pipe:0'];
    const info = external([...input,'-af','ebur128=peak=true:framelog=verbose','-f','null','-'],bytes);
    return Number(/True peak:\s*Peak:\s*(-?\d+(?:\.\d+)?) dBFS/.exec(info)?.[1]);
}

try {
    const { compileAuthored } = await load('compile');
    const { bindIndependent, independentBase, independentDefaults } = await load('independent');
    const { bindRevised, continuousEcbPresentation } = await load('revised');
    const { melodicPacingProfile } = await load('melodic-pacing');
    const { AuthoredMix, availableMixSlots, limitAsset } = await load('orchestration');
    const { independentMix, orchestrationVersion } = await load('mix-config');
    async function asset(id) {
        if (decoded.has(id)) return decoded.get(id);
        const expected = bank.samples[id] ?? oldPcm.get(id);
        const body = await readFile(bank.samples[id] ? join(bankPath,id+'.wav') : join(prior,expected.file));
        assert.equal(sha(body),expected.sha256);
        const pcm = bank.samples[id] ? Float32Array.from({length:expected.frames},(_,i)=>body.readInt16LE(44+2*i)/32768) :
            Float32Array.from({length:expected.frames},(_,i)=>body.readFloatLE(i*4));
        const row = limitAsset(id,pcm);
        decoded.set(id,row);
        return row;
    }
    const rows = [];
    for (const [breath,duration] of [['5-5',10],['4-4-6',14],['4-7-8',19]]) {
        const options = { ...independentDefaults(breath,'focus-practice'), prepGuidance:'guided', softFelt:true };
        const { launch, scoreText } = compileAuthored(id,rate,independentBase(options),.35,1);
        const base = await bindIndependent(launch,JSON.parse(scoreText),options,sha);
        const count = (duration + 2) * rate;
        const stereo = [new Float32Array(count),new Float32Array(count)];
        createCheckedRenderer(verified,'integrated',checkpoint)(...stereo);
        const comparison = [];
        for (const edition of ['phase-onset','melodic']) {
            const scored = await bindRevised(launch,base.score,base.descriptor,{arrival,bowlDb:0,ecbPresentation:continuousEcbPresentation,
                ...(edition==='melodic'?{pacingProfile:melodicPacingProfile}:{})},sha);
            for (const levels of [{bed:.35,note:.8},{bed:.65,note:.4},{bed:1,note:1}]) {
                const selection = independentMix(options,{...levels,voice:.4,signal:.75});
                const keys = [...new Set(availableMixSlots(scored.score,selection).map(({asset})=>asset.id))];
                const assets = await Promise.all(keys.map(asset));
                const box = Buffer.alloc(count*8), noteOnly = Buffer.alloc(count*4);
                let notePower = 0, bedPower = 0;
                const mixer = new AuthoredMix(scored.score,{version:orchestrationVersion,selection,assets},
                    (frame,_vl,_vr,nl,_nr,_sl,_sr,bl,br)=>{
                        noteOnly.writeFloatLE(nl,4*(frame-start));
                        if(frame>=190*rate){notePower+=nl*nl;bedPower+=(bl*bl+br*br)/2;}
                    },0,undefined,[],scored.descriptor);
                const shape = stereo.map(channel=>channel.slice());
                for(let i=0;i<count;i+=128){
                    const span=Math.min(count-i,128);
                    mixer.render(...shape.map(channel=>channel.subarray(i,i+span)),start+i,span);
                    for(let k=0;k<span;k++){
                        const frame=i+k;
                        box.writeFloatLE(shape[0][frame],frame*8);box.writeFloatLE(shape[1][frame],frame*8+4);
                    }
                }
                const combinedTruePeakDbtp=peak(box,2), noteTruePeakDbtp=peak(noteOnly,1);
                assert(combinedTruePeakDbtp<=-3 && Number.isFinite(noteTruePeakDbtp));
                rows.push({breath,edition,levels,combinedTruePeakDbtp,noteTruePeakDbtp,noteToBedRmsDb:db(notePower/bedPower),
                    noteReservations:scored.score.reservations.filter(s=>s.bus==='note').length});
                if(levels.bed===.35){
                    // Ease only the excerpt edges, leaving the actual entry and cycle boundaries untouched.
                    const edge=Math.round(.035*rate);
                    for(let i=0;i<count;i++){
                        const gain=Math.min(1,i/edge,(count-i-1)/edge);
                        for(let channel=0;channel<2;channel++){
                            const at=(2*i+channel)*4;
                            box.writeFloatLE(box.readFloatLE(at)*gain,at);
                        }
                    }
                    comparison.push(box);
                }
            }
        }
        const audio=Buffer.concat([comparison[0],Buffer.alloc(rate*8),comparison[1]]);
        external(['-y','-v','error','-f','f32le','-ar',String(rate),'-ac','2','-i','pipe:0','-c:a','pcm_s24le',
            join(target,'auditions',`breathward-${breath}-old-then-melodic.wav`)],audio);
        console.log(breath, 'qualified');
    }
    await writeFile(join(target,'MELODIC_COMPARISON_MEASUREMENTS.json'),JSON.stringify({rate,sequence:'Old, 1 s silence, new. Identical bed and mix.',rows},null,2)+'\n');
} finally { await vite.close(); }
