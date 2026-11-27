/* Independent prototype corresponding to r2_dsp.py. No DOM or Node dependency. */
const tau = 2 * Math.PI;
const clamp = x => Math.max(0, Math.min(1, x));

function hash(frame, seed, lane) {
    let x = (frame * 3 + seed + lane) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    x = (x ^ (x >>> 16)) >>> 0;
    return Math.sqrt(3) * ((x + 0.5) / 2 ** 31 - 1);
}

function makeField(row, fs) {
    const initial = row.initial;
    const operations = row.curves_frames;
    return (frame, phase = false) => {
        let sum = phase ? initial * frame : initial;
        for (const [a, b, delta] of operations) {
            if (frame <= a) break;
            const u = clamp((frame - a) / (b - a));
            const weight = phase
                ? (b - a) * u ** 3 * (1 - u * 0.5) + Math.max(frame - b, 0)
                : u * u * (3 - 2 * u);
            sum += delta * weight;
        }
        return phase ? sum / fs : sum;
    };
}

function makeSOS(rows, state) {
    const history = rows.map((_, i) => state ? state[i].map(x => Float64Array.from(x))
        : [new Float64Array(2), new Float64Array(2)]);
    return (x, ear) => {
        for (let i = 0; i < rows.length; ++i) {
            const [b0, b1, b2, , a1, a2] = rows[i];
            const z = history[i];
            const y = b0 * x + z[0][ear];
            z[0][ear] = b1 * x - a1 * y + z[1][ear];
            z[1][ear] = b2 * x - a2 * y;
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

export function createRenderer(program, mode = "integrated", checkpoint = null) {
    if (!["integrated", "uncoupled"].includes(mode)) throw new RangeError("Unsupported mode");
    if (checkpoint && checkpoint.blend_mode !== mode) throw new RangeError("Checkpoint mode differs");
    let pos = checkpoint ? checkpoint.frame : 0;
    let filterNum = 0;
    const filter = rows => makeSOS(rows, checkpoint?.filter_state[filterNum++]);
    const fields = Object.fromEntries(Object.entries(program.curves).map(([key, value]) => [key, makeField(value, program.fs)]));
    const tint = program.tilt.map(([pole, b]) => filter([[b, 0, 0, 1, -pole, 0]]));
    const hp = filter(program.hp);
    const room = makeBank(program.room, filter);
    const body = makeBank(program.body, filter);
    const dry = filter(program.uncoupled_lp);
    const lanes = Object.entries(program.oscillators).map(([id, parts]) => {
        const prefix = "tones." + id + ".";
        const f = fields[prefix + "left_hz"];
        const shift = fields[prefix + "signed_delta_hz"];
        const gain = fields[prefix + "peak_gain"];
        const compiledParts = parts.map(([ratio, amp]) => [ratio, typeof amp === "number"
            ? n => amp * gain(n) : fields[prefix + amp]]);
        return [f, shift, compiledParts];
    });
    function oneNoise(n, ear, cut, center, amount) {
        const w = hash(n, program.seed_u32, ear);
        let pink = 0;
        for (const f of tint) pink += f(w, ear);
        pink = hp(pink, ear);
        return mode === "integrated"
            ? room(pink, cut, ear) + amount * body(pink, center, ear)
            : dry(pink, ear);
    }
    return (left, right, toneOnly = false) => {
        if (left.length !== right.length || pos + left.length > program.frames) throw new RangeError("Invalid output block");
        for (let i = 0; i < left.length; ++i, ++pos) {
            let l = 0;
            let r = 0;
            for (const [f, offset, partials] of lanes) {
                const lc = f(pos, true);
                const rc = lc + offset(pos, true);
                for (const [ratio, g] of partials) {
                    const gain = g(pos);
                    if (gain === 0) continue;
                    l += gain * sine(ratio * lc);
                    r += gain * sine(ratio * rc);
                }
            }
            const lfo = sine(fields["motion.rate_hz"](pos, true));
            const gain = mode === "integrated"
                ? Math.pow(10, lfo * fields["motion.common_am_db_pp"](pos) / 40) : 1;
            const trim = fields["output.trim"](pos);
            if (toneOnly) {
                left[i] = l * gain * trim;
                right[i] = r * gain * trim;
                continue;
            }
            const cut = fields["masker.cutoff_hz"](pos) * (1 + lfo * fields["motion.cutoff_fraction"](pos));
            const center = fields["masker.local_center_hz"](pos);
            const amount = fields["masker.local_gain"](pos);
            const rho = fields["masker.rho"](pos);
            const mid = oneNoise(pos, 0, cut, center, amount) * Math.sqrt((1 + rho) * 0.5);
            const side = oneNoise(pos, 1, cut, center, amount) * Math.sqrt((1 - rho) * 0.5);
            const noiseGain = fields["masker.gain"](pos) * gain;
            left[i] = (l * gain + (mid + side) * noiseGain) * trim;
            right[i] = (r * gain + (mid - side) * noiseGain) * trim;
        }
    };
}
