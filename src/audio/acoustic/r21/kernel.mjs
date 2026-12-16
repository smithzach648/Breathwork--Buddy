/* Real-time adaptation of the frozen vendor/engine/r2/validation/r2_core.mjs.
 * Indexed loops and prepacked histories preserve its operation order and checkpoint layout.
 */
const tau = 2 * Math.PI;
const clamp = x => Math.max(0, Math.min(1, x));
const noiseScale = Math.sqrt(3);

function hash(frame, seed, lane) {
    let x = (frame * 3 + seed + lane) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    x = (x ^ (x >>> 16)) >>> 0;
    return noiseScale * ((x + 0.5) / 2 ** 31 - 1);
}

function makeField({ initial, curves_frames: operations }, fs) {
    let completed = 0;
    let settled = initial;
    return (frame, phase = false) => {
        if (!phase) {
            // Rendering only advances frames. Fold completed curves in their original order.
            // A restored renderer starts with a fresh cursor and folds the same prefix.
            while (completed < operations.length && frame >= operations[completed][1]) {
                settled += operations[completed][2];
                completed++;
            }
            let sum = settled;
            for (let i = completed; i < operations.length; ++i) {
                const row = operations[i];
                const a = row[0], b = row[1], delta = row[2];
                if (frame <= a) break;
                const u = (frame - a) / (b - a);
                sum += delta * (u * u * (3 - 2 * u));
            }
            return sum;
        }
        let sum = initial * frame;
        for (let i = 0; i < operations.length; ++i) {
            const row = operations[i];
            const a = row[0], b = row[1], delta = row[2];
            if (frame <= a) break;
            const duration = b - a;
            if (frame >= b) {
                sum += delta * (duration * 0.5 + (frame - b));
                continue;
            }
            const u = (frame - a) / duration;
            const weight = duration * u ** 3 * (1 - u * 0.5);
            sum += delta * weight;
        }
        return sum / fs;
    };
}

function makeSOS(rows, state, histories) {
    const coefficients = new Float64Array(rows.length * 5);
    const history = new Float64Array(rows.length * 4);
    for (let i = 0; i < rows.length; ++i) {
        const [b0, b1, b2, , a1, a2] = rows[i];
        coefficients.set([b0, b1, b2, a1, a2], i * 5);
        if (state) history.set([...state[i][0], ...state[i][1]], i * 4);
    }
    histories.push(history);
    return (x, ear) => {
        for (let c = 0, z = ear; c < coefficients.length; c += 5, z += 4) {
            const y = coefficients[c] * x + history[z];
            history[z] = coefficients[c + 1] * x - coefficients[c + 3] * y + history[z + 2];
            history[z + 2] = coefficients[c + 2] * x - coefficients[c + 4] * y;
            x = y;
        }
        return x;
    };
}

function makeBank(spec, filter) {
    const filters = spec.sos_by_cutoff.map(filter);
    const grid = spec.cutoff_grid_hz.map(Math.log);
    return (x, hz, ear) => {
        const log = Math.log(hz);
        let hi = 1;
        while (hi < grid.length - 1 && log >= grid[hi]) ++hi;
        const weight = clamp((log - grid[hi - 1]) / (grid[hi] - grid[hi - 1]));
        let out = 0;
        for (let j = 0; j < filters.length; ++j) {
            const y = filters[j](x, ear);
            if (j === hi - 1) out += (1 - weight) * y;
            if (j === hi) out += weight * y;
        }
        return out;
    };
}

function sine(cycles) {
    return Math.sin(tau * (cycles - Math.floor(cycles)));
}

export function createRenderer(program, mode = "integrated", checkpoint = null, carrierScale = 1) {
    if (!["integrated", "uncoupled"].includes(mode)) throw new RangeError("Unsupported mode");
    if (checkpoint && checkpoint.blend_mode !== mode) throw new RangeError("Checkpoint mode differs");
    const integrated = mode === "integrated";
    let pos = checkpoint?.frame ?? 0;
    let filterNum = 0;
    const histories = [];
    const filter = rows => makeSOS(rows, checkpoint?.filter_state[filterNum++], histories);
    const fields = Object.fromEntries(Object.entries(program.curves).map(([key, value]) => [key, makeField(value, program.fs)]));
    const tint = program.tilt.map(([pole, b]) => filter([[b, 0, 0, 1, -pole, 0]]));
    const hp = filter(program.hp);
    const room = makeBank(program.room, filter);
    const body = makeBank(program.body, filter);
    const dry = filter(program.uncoupled_lp);
    const lanes = Object.entries(program.oscillators).map(([id, parts]) => {
        const prefix = "tones." + id + ".";
        const frequency = fields[prefix + "left_hz"];
        const offset = fields[prefix + "signed_delta_hz"];
        const gain = fields[prefix + "peak_gain"];
        const partials = parts.map(([ratio, amp]) => ({ ratio, gain: typeof amp === "number"
            ? n => amp * gain(n) : fields[prefix + amp] }));
        return { frequency, offset, partials };
    });
    const rate = fields["motion.rate_hz"], motion = fields["motion.common_am_db_pp"];
    const trimLevel = fields["output.trim"], maskCut = fields["masker.cutoff_hz"], cutoffFraction = fields["motion.cutoff_fraction"];
    const maskCenter = fields["masker.local_center_hz"], maskBody = fields["masker.local_gain"];
    const maskRho = fields["masker.rho"], maskLevel = fields["masker.gain"];
    function oneNoise(n, ear, cut, center, amount) {
        const w = hash(n, program.seed_u32, ear);
        let pink = 0;
        for (let i = 0; i < tint.length; ++i) pink += tint[i](w, ear);
        pink = hp(pink, ear);
        return integrated ? room(pink, cut, ear) + amount * body(pink, center, ear) : dry(pink, ear);
    }
    const render = (left, right, toneOnly = false) => {
        if (left.length !== right.length || pos + left.length > program.frames) throw new RangeError("Invalid output block");
        for (let i = 0; i < left.length; ++i, ++pos) {
            let l = 0;
            let r = 0;
            for (let lane = 0; lane < lanes.length; ++lane) {
                const { frequency, offset, partials } = lanes[lane];
                const lc = frequency(pos, true);
                const rc = lc + offset(pos, true);
                for (let part = 0; part < partials.length; ++part) {
                    const { ratio, gain: level } = partials[part];
                    const gain = level(pos);
                    if (gain === 0) continue;
                    l += gain * sine(ratio * lc);
                    r += gain * sine(ratio * rc);
                }
            }
            const lfo = sine(rate(pos, true));
            const gain = integrated ? Math.pow(10, lfo * motion(pos) / 40) : 1;
            const trim = trimLevel(pos);
            const toneGain = gain * carrierScale;
            if (toneOnly) {
                left[i] = l * toneGain * trim;
                right[i] = r * toneGain * trim;
                continue;
            }
            const cut = maskCut(pos) * (1 + lfo * cutoffFraction(pos));
            const center = maskCenter(pos);
            const amount = maskBody(pos);
            const rho = maskRho(pos);
            const mid = oneNoise(pos, 0, cut, center, amount) * Math.sqrt((1 + rho) * 0.5);
            const side = oneNoise(pos, 1, cut, center, amount) * Math.sqrt((1 - rho) * 0.5);
            const noiseGain = maskLevel(pos) * gain;
            left[i] = (l * toneGain + (mid + side) * noiseGain) * trim;
            right[i] = (r * toneGain + (mid - side) * noiseGain) * trim;
        }
    };
    // Transport calls this only after rendering has frozen. Normal DSP never copies history.
    render.checkpoint = programSha256 => ({
        schema: 'bbw.dsp.checkpoint/1.1.0', program_sha256: programSha256,
        fs: program.fs, program_frames: program.frames, blend_mode: mode, frame: pos,
        filter_state: histories.map(history => Array.from({ length: history.length / 4 }, (_, section) => {
            const i = section * 4;
            return [[history[i], history[i + 1]], [history[i + 2], history[i + 3]]];
        })),
    });
    return render;
}
