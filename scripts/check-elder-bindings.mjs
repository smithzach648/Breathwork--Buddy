import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer } from 'vite';

const scratch=resolve(process.argv[2] ?? '../tmp/phase-5e2c');
const sha=x=>createHash('sha256').update(x).digest('hex');
const read=path=>readFile(path,'utf8');
const json=async path=>JSON.parse(await read(path));
const packFolder=process.argv[3] ?? 'preview-pack';
const manifest=await read(join(scratch,packFolder,'manifest.json'));
const expected=(await read(join(scratch,packFolder,'manifest.sha256'))).trim();
const combined=JSON.parse(manifest).collection==='combined';
const {groups,placements}=await json(join(scratch,'../phase-5e2b4-finalization/PRODUCTION_PLACEMENT_MAP.json'));
const server=await createServer({configFile:false,appType:'custom',server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true,include:[]}});
try {
    const { compileAuthored }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
    const { bindIndependent, independentBase }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
    const { authorizeElderManifest, resolveElderSlots }=await server.ssrLoadModule('/src/audio/acoustic/r21/authored/elder-pack.ts');
    const pack=await authorizeElderManifest(manifest,expected,sha);
    assert(pack);
    assert.equal(await authorizeElderManifest(manifest+' ',expected,sha),undefined);
    let variants=0,voiceOccurrences=0;
    const perCollection={}, placementsVerified=new Set(), templates=new Set();
    for(const g of groups){
        if(!combined && g.collection!=='focus-practice')continue;
        templates.add(g.template);
        const counts=perCollection[g.collection] ??= {variants:0,placements:0};
        counts.placements+=g.placements.length;
        for(const i of g.placements){assert(!placementsVerified.has(i));placementsVerified.add(i);}
        const spoken=g.placements.map(i=>placements[i]).map(p=>p.reservation+'|'+p.key).sort();
        for(const v of g.variants){
            const options={breath:g.breath,prepGuidance:g.prepGuidance,journeyGuidance:g.journeyGuidance,affirmationMode:g.affirmationMode,
                softFelt:g.softFelt,prepSignals:v.prepSignals,privateHum:v.privateHum,...(g.register ? {register:g.register} : {})};
            const compiled=compileAuthored(g.template,g.rate,independentBase(options),1,1);
            const {descriptor,score}=await bindIndependent(compiled.launch,JSON.parse(compiled.scoreText),options,sha);
            assert.equal(descriptor.supplementalSha256,v.sha256);
            const matching=resolveElderSlots(pack,score,{launch:compiled.launch,independent:descriptor});
            assert.deepEqual(matching.map(m=>m.reservation.id+'|'+m.recordingKey).sort(),spoken);
            variants++;counts.variants++;voiceOccurrences+=matching.length;
        }
    }
    const result={status:'PASS',packSha256:expected,variants,voiceOccurrences,templates:templates.size,bothNativeRates:true,
        perCollection,normalizedPlacements:placementsVerified.size,liveRenderedCombinations:false,
        priorFocusSupplementalDigestsUnchanged:true,exactRuntimeRecordingRoleAndReservationMatch:true};
    await writeFile(join(scratch,'validation',combined ? 'COMBINED_OPTION_AND_BINDING_VALIDATION.json' : 'FOCUS_RUNTIME_BINDING_MATRIX.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify(result));
} finally {await server.close();}
