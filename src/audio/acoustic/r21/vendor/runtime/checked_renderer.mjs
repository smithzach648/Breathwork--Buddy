/* R2.1 checkout API. Hash and structural checks are outside the audio callback. */
import { createRenderer as renderBench } from "../../kernel.mjs";

const known = new WeakSet();
const ensure = (ok, why) => { if (!ok) throw new RangeError(why); };
const count = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const hex = /^[0-9a-f]{64}$/;
const definedRates = [44100, 48000];
const keys = [
    ...["base","octave","color"].flatMap(prefix => ["left_hz","signed_delta_hz","peak_gain"].map(key => "tones." + prefix + "." + key)),
    "tones.color.fifth_gain","tones.color.octave_gain","masker.cutoff_hz","masker.local_center_hz",
    "masker.local_gain","masker.rho","masker.gain","motion.rate_hz","motion.cutoff_fraction","motion.common_am_db_pp","output.trim",
].sort();
const finite = x => typeof x === "number" && Number.isFinite(x);
const isList = (value, n) => Array.isArray(value) && value.length === n;

function programCheck(p) {
    ensure(p && p.schema === "bbw.dsp.compiled-program/1.0.0", "program schema");
    ensure(definedRates.includes(p.fs), "program sample rate");
    ensure(count(p.frames, 1) && p.frames < Math.floor(2 ** 32 / 3), "program frame range");
    ensure(count(p.seed_u32) && p.seed_u32 < 2 ** 32, "program noise seed");
    ensure(JSON.stringify(Object.keys(p.curves ?? {}).sort()) === JSON.stringify(keys), "program control fields");
    for (const lane of Object.values(p.curves)) {
        ensure(finite(lane.initial) && finite(lane.final) && Array.isArray(lane.curves_frames), "program curve shape");
        let last = 0;
        let sum = lane.initial;
        for (const row of lane.curves_frames) {
            ensure(isList(row, 3), "program curve row");
            const [a,b,delta] = row;
            ensure(count(a) && count(b) && a >= last && b > a && b <= p.frames && finite(delta), "program curve bounds");
            last = b;
            sum += delta;
        }
        ensure(Math.abs(sum - lane.final) < 1e-8, "program curve endpoint");
    }
    ensure(isList(p.tilt,12) && p.tilt.every(z => isList(z,2) && z.every(finite) && Math.abs(z[0]) < 1), "program tilt shape");
    const sos = rows => Array.isArray(rows) && rows.length > 0 && rows.every(c =>
        isList(c,6) && c.every(finite) && c[3] === 1 && Math.abs(c[5]) < 1 &&
        1 + c[4] + c[5] > 0 && 1 - c[4] + c[5] > 0);
    ensure(sos(p.hp) && sos(p.uncoupled_lp), "program standalone filters");
    for (const [key,n] of [["room",7],["body",5]]) {
        const d=p[key];
        ensure(d && isList(d.cutoff_grid_hz,n) && d.cutoff_grid_hz.every((t,i,list) =>
            finite(t) && t > 0 && t < p.fs/2 && (!i || t > list[i-1])), "program filter grid");
        ensure(isList(d.sos_by_cutoff,n) && d.sos_by_cutoff.every(sos), "program filter coefficients");
    }
    ensure(JSON.stringify(Object.keys(p.oscillators ?? {}).sort()) === JSON.stringify(["base","color","octave"]), "oscillator roles");
    for (const [role,components] of Object.entries(p.oscillators)) {
        ensure(Array.isArray(components) && components.length > 0 && components.every(z =>
            isList(z,2) && finite(z[0]) && z[0] >= 1 && z[0] <= 8 &&
            (finite(z[1]) || keys.includes("tones."+role+"."+z[1]))), "oscillator partials");
    }
}

function lock(x) {
    if (x && typeof x === "object" && !Object.isFrozen(x)) {
        for (const child of Object.values(x)) lock(child);
        Object.freeze(x);
    }
    return x;
}

async function webCryptoDigest(programJson) {
    const sum = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(programJson)));
    return Array.from(sum,x=>x.toString(16).padStart(2,"0")).join("");
}

export async function verifyLaunch(raw, expected = null, digestProgram = webCryptoDigest) {
    ensure(raw && raw.schema === "bbw.dsp.verified-launch/1.1.0", "launch schema");
    ensure(typeof raw.program_json === "string" && raw.program_json.length <= 262144, "program payload");
    ensure(typeof raw.program_sha256 === "string" && hex.test(raw.program_sha256), "program digest shape");
    if (expected !== null) ensure(raw.program_sha256 === expected, "pinned program digest");
    const digest = await digestProgram(raw.program_json);
    ensure(digest === raw.program_sha256, "compiled program digest mismatch");
    const program = JSON.parse(raw.program_json);
    programCheck(program);
    ensure(raw.fs === program.fs && raw.frames === program.frames, "launch clock mismatch");
    const authorized=lock({program,program_sha256:digest,fs:program.fs,frames:program.frames});
    known.add(authorized);
    return authorized;
}

export function validateCheckpoint(verified, mode, checkpoint) {
    ensure(known.has(verified), "launch has not been verified in this runtime");
    ensure(mode === "integrated" || mode === "uncoupled", "invalid blend mode");
    if (checkpoint == null) return;
    ensure(checkpoint.schema === "bbw.dsp.checkpoint/1.1.0", "checkpoint schema");
    ensure(checkpoint.program_sha256 === verified.program_sha256, "checkpoint program digest mismatch");
    ensure(checkpoint.fs === verified.fs && checkpoint.program_frames === verified.frames, "checkpoint clock mismatch");
    ensure(checkpoint.blend_mode === mode, "checkpoint mode mismatch");
    ensure(count(checkpoint.frame) && checkpoint.frame <= verified.frames, "checkpoint frame range");
    const p = verified.program;
    const lengths = [...p.tilt.map(() => 1), p.hp.length, ...p.room.sos_by_cutoff.map(x=>x.length),
        ...p.body.sos_by_cutoff.map(x=>x.length), p.uncoupled_lp.length];
    ensure(isList(checkpoint.filter_state,lengths.length), "checkpoint filter count");
    ensure(checkpoint.filter_state.every((group,i) => isList(group,lengths[i]) && group.every(section =>
        isList(section,2) && section.every(row=>isList(row,2) && row.every(finite)))), "checkpoint filter dimensions or coefficients");
}

export function createCheckedRenderer(verified, mode="integrated", checkpoint=null) {
    validateCheckpoint(verified,mode,checkpoint);
    return renderBench(verified.program,mode,checkpoint);
}
