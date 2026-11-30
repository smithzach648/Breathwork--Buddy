import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { readEditorialAmendment } from './phase-5e2b4-editorial.mjs';

const repo = process.cwd();
const evidence = resolve(process.argv[2] ?? '../tmp/phase-5e2b4-finalization');
const project = resolve(repo, '..');
const priorEvidence = join(project, 'tmp/phase-5e2b4');
const source = join(priorEvidence, 'inputs');
const amendmentName = 'BBW_PHASE_5E_2B_3_EDITORIAL_AMENDMENT_v0_2.md';
const amendmentHash = 'f6eb13df49de8cf1fdfed5d07f1cab13928b74650faa308a27e2e0f0f2319a61';
const authors = join(source, 'authors');
const method = join(source, 'method');
const read = file => readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));
const digest = value => createHash('sha256').update(value).digest('hex');
const emit = (name, value) => writeFile(join(evidence, name), JSON.stringify(value, null, 2) + '\n');
const rates = [44100, 48000];
const affirmationKeys = {
    'focus-practice': 'bbw.elder.authorship.v2.654293c6e3eadad99cb0',
    'living-substrate': 'bbw.elder.authorship.v2.d9f32a2097b7b2835f62',
};
const collections = { 'Focus Practice': 'focus-practice', 'Living Substrate': 'living-substrate' };
const manuscriptName = {
    'Focus Practice': '02_FOCUS_PRACTICE_JOURNEY_MANUSCRIPT.md',
    'Living Substrate': '03_LIVING_SUBSTRATE_JOURNEY_MANUSCRIPT.md',
};
const sourceFiles = [
    ['governing editorial amendment v0.2', join(evidence, amendmentName), amendmentHash],
    ['accepted preflight ZIP', join(project, 'BBW_PHASE_5E_2B_4_PRIVATE_REVIEW.zip'), '36162b7cefa8b58d86af021ada88addfd7799c96107a70cbd033c7a589ad251e'],
    ['approved authorship v0.1', join(source, 'authors.zip'), '99a0f6822872d89c22edb394424e7c38711cf92c1baeb043b3a53c3b38304581'],
    ['methodology v0.2', join(source, 'method.zip'), '6e47c79536cfdcb5b81dea24df780adf0ed23895c93b2e4b6e813542de7bc8e7'],
    ['historical only', 'C:/Users/smith/Downloads/BBW_Phase_5E_2B_Editorial_Review.zip', '994e4f38e5f75f06b021860599586e8ebdf1de9a2248ea14669deb6b17392c31'],
    ['original Focus inventory', join(project, 'BBW_FOCUS_PRACTICE_NARRATION_PRODUCTION_INVENTORY.json'), 'cba732da6f2903392a9f11ad1e1a44a23f147af23f15b8a5a9742447daf608b2'],
    ['original Living inventory', join(project, 'BBW_LIVING_SUBSTRATE_NARRATION_PRODUCTION_INVENTORY.json'), 'c4314fd65dbbcbf8e5d5f51e567338a03a935336bcc11786c3a9d03166eff69f'],
    ['finalized report', join(project, 'BBW_PHASE_5E_2A_IMPLEMENTATION_REPORT.md'), '1430c9497608fcac4c85b2c432076f57784c8ae77c2c65555349040a11e39783'],
    ['mastering specification', join(project, 'BBW_JOURNEY_NARRATOR_PRODUCTION_AND_MASTERING_SPEC.md'), 'b7266aed4567e096e7e6293bc1f195f6ee4c251b783b89753880b836920cc0ab'],
    ['frozen R2.1', join(project, 'tmp/phase-5a/BBW_DSP_Acoustic_Identity_and_Journey_R2_1-1.zip'), '112d9222d16c61ba5e97ca6143e097981780fc68763759dd4e6fa26a401f1575'],
    ['frozen R3.0', join(project, 'tmp/phase-5a/BBW_Phase_R3_Focus_Practice_and_Journey_Library.zip'), '14eccf6a1ca5e33bf3c51bb733fd4b7c11fbda1b2f9d8f9870ca56d8d99e4de4'],
    ['frozen R3.1', 'C:/Users/smith/Downloads/BBW_Phase_R3_1_Living_Substrate_Journey_Library.zip', '22e804b2c71cb294d7db95443769e2e699aa1a33820b6f34b417bb7a643860c7'],
];
const normalize = s => s.replaceAll('\r\n', '\n');
const chars = text => Array.from(text).length;
const words = text => text.trim().split(/\s+/u).length;
const refKey = (...parts) => parts.join('|');

function readCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            if (quoted && text[i + 1] === '"') { field += '"'; i++; }
            else quoted = !quoted;
        } else if (c === ',' && !quoted) { row.push(field); field = ''; }
        else if (c === '\n' && !quoted) {
            row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '';
        } else field += c;
    }
    if (row.length || field) rows.push([...row, field]);
    assert(!quoted);
    const header = rows.shift();
    return rows.map(row => {
        assert.equal(row.length, header.length);
        return Object.fromEntries(header.map((k, i) => [k, row[i]]));
    });
}
const toCsv = rows => rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n') + '\r\n';

function manuscriptForms(body, pattern) {
    const content = normalize(body), markers = [...content.matchAll(pattern)];
    const table = new Map();
    for (const section of markers) {
        const rest = content.slice(section.index + section[0].length);
        const next = /^#{1,3} /m.exec(rest);
        const block = rest.slice(0, next?.index ?? rest.length);
        const forms = [...block.matchAll(/^\*\*(Guided|Familiar|Poetic)\*\*\n\n([\s\S]+?)(?=\n\n(?:\*\*|\[)|\s*$)/gm)];
        for (const [, form, spoken] of forms) {
            const key = refKey(section[1], form.toLowerCase());
            const existing = table.get(key) ?? [];
            table.set(key, [...existing, { text: spoken.trim(), line: 1 + content.slice(0, section.index).split('\n').length - 1 }]);
        }
    }
    return table;
}

async function run() {
    const inputFiles = [];
    for (const [role, path, expected] of sourceFiles) {
        const actual = digest(await readFile(path));
        inputFiles.push({ role, path, expected, actual });
        assert.equal(actual, expected, path);
    }
    const members = [];
    for (const line of (await read(join(authors, 'MANIFEST_SHA256.txt'))).trim().split(/\r?\n/)) {
        const [, expected, name] = /^([a-f0-9]{64})  ([\w.-]+)$/.exec(line);
        const actual = digest(await readFile(join(authors, name)));
        assert.equal(actual, expected, name); members.push({ name, expected, actual });
    }
    assert.equal(members.length, 7);
    const proposal = await json(join(authors, '04_CANDIDATE_RECORDING_AND_BINDING_INVENTORY.json'));
    assert.equal(proposal.schema, 'bbw.narration-authorship-proposal/2.0.0');
    const csv = readCsv(await read(join(authors, '06_RECORDING_INDEX.csv')));
    const audit = readCsv(await read(join(method, 'CUE_DIRECTION_AUDIT.csv')));
    const manuscript = normalize(await read(join(authors, '01_SHARED_PREPARATION_AND_RETURN.md')));
    const preparationText = manuscriptForms(manuscript, /^## (orientation|gentle-pacing|natural|body-[1-5]|tuning|space|entry)$/gm);
    const journeyText = {};
    for (const [collection, filename] of Object.entries(manuscriptName))
        journeyText[collection] = manuscriptForms(await read(join(authors, filename)), /^### [^·\n]+ · ([\w.-]+)$/gm);
    const amendment = readEditorialAmendment(await read(join(evidence, amendmentName)), proposal, manuscript,
        normalize(await read(join(authors, manuscriptName['Living Substrate']))));
    const earlier = await json(join(priorEvidence, 'PRODUCTION_PLACEMENT_MAP.json'));
    const earlierQueue = await json(join(priorEvidence, 'BBW_PHASE_5E_2B_5_PRODUCTION_QUEUE.json'));
    assert(earlierQueue.recordings.every(r => !amendment.superseded.has(r.recordingKey) ||
        (r.eligible ? r.semanticRole.startsWith('prep.') : r.semanticRole.includes('warmth-returns'))));
    assert.equal(earlierQueue.recordings.filter(r => !r.eligible).length,
        amendment.archival.filter(r => earlierQueue.recordings.some(prior => prior.recordingKey === r.recordingKey && !prior.eligible)).length);
    const derivative = '# Editorial amendment v0.2 applied · private working derivative\n\n';
    await writeFile(join(evidence, '01_SHARED_PREPARATION_AND_RETURN_WORKING_v0_2.md'), derivative + amendment.shared);
    await writeFile(join(evidence, '03_LIVING_SUBSTRATE_JOURNEY_MANUSCRIPT_WORKING_v0_2.md'), derivative + amendment.living);
    const methodology = normalize(await read(join(method, 'FOCUS_LEVEL_EXPERIENTIAL_METHODOLOGY_AND_NARRATIVE_BIBLE.md')));
    for (const [readable, collection] of Object.entries(collections)) {
        const start = '**' + readable + ' — \x60bbw.affirmation.' + collection + '/1.0.0\x60**\n\n';
        assert(methodology.includes(start));
        const canonical = methodology.split(start)[1].split('\n\n**')[0].split('\n\nOptional spoken lead-in')[0].trim();
        const written = manuscript.split('## ' + readable + ' — canonical affirmation\n')[1]
            .split('\n\nNo abridgment.')[0].trim().replace(/^Optional lead-in included in candidate recording: [^\n]+\n\n/, '');
        assert.equal(canonical, written);
        assert.equal(words(canonical), collection === 'focus-practice' ? 72 : 81);
        const recording = proposal.recordings.find(x => x.recordingKey === affirmationKeys[collection]);
        assert.equal(recording.spokenText, 'Let these words become your intention.\n\n' + canonical);
    }

    const recordingByKey = new Map(proposal.recordings.map(r => [r.recordingKey, r]));
    const csvByKey = new Map(csv.map(row => [row.recording_key, row]));
    assert.equal(recordingByKey.size, 118); assert.equal(csvByKey.size, 118);
    const original = new Map();
    for (const [collection, name] of [
        ['Focus Practice', 'BBW_FOCUS_PRACTICE_NARRATION_PRODUCTION_INVENTORY.json'],
        ['Living Substrate', 'BBW_LIVING_SUBSTRATE_NARRATION_PRODUCTION_INVENTORY.json'],
    ]) {
        const inventory = await json(join(project, name));
        for (const r of inventory.recordings) original.set(refKey(collection, r.recordingId), r);
    }
    const fromAudit = new Map(audit.map(r => [refKey(r.collection, r.source_recording_id), r]));
    assert.equal(original.size, 143); assert.equal(fromAudit.size, 143);
    const timings = await json(join(repo, 'src/audio/acoustic/r21/authored/timing-pins.json'));
    const programs = (await json(join(repo, 'src/audio/acoustic/r21/registry/programs.json'))).programs;
    const launches = Object.fromEntries(await Promise.all(rates.map(async rate =>
        [rate, await json(join(repo, 'src/audio/acoustic/r21/registry/launches-' + rate + '.json'))])));
    const app = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
        server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
    try {
        const { compileAuthored } = await app.ssrLoadModule('/src/audio/acoustic/r21/authored/compile.ts');
        const { sampleFrame: at, canonicalJson } = await app.ssrLoadModule('/src/audio/acoustic/r21/authored/contract.ts');
        const { bindIndependent, independentBase, priorSupplementalScoreVersion, supplementalScoreVersion, voiceRole, phaseMarkers } =
            await app.ssrLoadModule('/src/audio/acoustic/r21/authored/independent.ts');
        assert.deepEqual([...phaseMarkers].map(a => [a, a + 6000]), proposal.candidatePreparation.signalWindowsMs);
        const old = new Map(), programPins = [];
        for (const program of programs) for (const rate of rates) {
            const pin = program.rates[rate], launch = launches[rate][pin.programSha256];
            assert(launch && launch.fs === rate && launch.frames === pin.frames);
            assert.equal(digest(launch.program_json), pin.programSha256);
            const sealed = JSON.parse(launch.program_json);
            const firstQuiet = 465 * rate, lastQuiet = 555 * rate - 1;
            for (const [lane, parts] of Object.entries(sealed.oscillators)) for (const [, amplitude] of parts) {
                if (amplitude === 0) continue;
                const curve = sealed.curves['tones.' + lane + '.' + (typeof amplitude === 'string' ? amplitude : 'peak_gain')];
                assert(curve);
                const crosses = curve.curves_frames.some(([a, b, delta]) => a < lastQuiet && b > firstQuiet && delta !== 0);
                const atEntry = curve.curves_frames.reduce((sum, [, b, delta]) => b <= firstQuiet ? sum + delta : sum, curve.initial);
                assert(!crosses && atEntry === 0, refKey(program.id, rate, lane, 'protected carrier'));
            }
            programPins.push({ template: program.id, rate, program: pin.programSha256, frames: pin.frames, protectedCarrier: 'zero' });
            for (const [key, byRate] of Object.entries(timings.templates[program.id])) {
                const [breath, guidance, intent, register, chime, note] = key.split('/');
                const options = { breath, guidance, intent, chime: chime === '1', note: note === '1',
                    ...(register !== '-' ? { register } : {}) };
                const compiled = compileAuthored(program.id, rate, options, 1, 1);
                assert.equal(digest(compiled.scoreText), byRate[rate]);
                old.set(refKey(program.id, rate, key), { ...compiled, score: JSON.parse(compiled.scoreText) });
            }
        }
        assert.equal(programPins.length, 24);
        const voiceMap = new Map(), authoredChecks = [], manuscriptConflicts = [], amendedBindings = [];
        let originalSlots = 0, originalOptions = 0, originalRatePairs = 0, oldPlacementsVerified = 0;
        for (const [bi, b] of proposal.bindings.entries()) {
            const id = refKey(b.collection, b.sourceRecordingId), prior = original.get(id), audited = fromAudit.get(id);
            assert(prior && audited && prior.cueId === b.cueId && audited.cue_id === b.cueId, id);
            assert.deepEqual(b.originalSlots, prior.slots, id);
            const formKeys = Object.entries(b.candidateRecordingsByPriorForm);
            const collection = collections[b.collection];
            const firstSlot = b.originalSlots[0];
            assert(firstSlot);
            const prepName = /(?:r3|ls)\.prep\.(.+)$/.exec(b.cueId)?.[1];
            const role = firstSlot.reservationId === 'affirmation-guide' ? 'affirmation' :
                firstSlot.earliestPermittedOnsetMs < 900000 ? 'preparation' : 'journey';
            for (const [form, key] of formKeys) {
                const r = recordingByKey.get(key);
                assert(r?.sourceReferences.some(ref => ref.collection === b.collection && ref.sourceRecordingId === b.sourceRecordingId &&
                    ref.cueId === b.cueId && ref.priorForm === form), key);
                if (role === 'affirmation') assert.equal(key, affirmationKeys[collection]);
                else {
                    const textForm = role === 'preparation' && form === 'poetic' ? 'guided' : form;
                    const found = role === 'preparation' ? preparationText.get(refKey(prepName, textForm)) :
                        journeyText[b.collection].get(refKey(b.cueId, textForm));
                    if (!found?.length || !found.every(x => normalize(x.text) === normalize(r.spokenText))) {
                        manuscriptConflicts.push({ file: role === 'preparation' ? '01_SHARED_PREPARATION_AND_RETURN.md' : manuscriptName[b.collection],
                            role, cueId: b.cueId, form, key, manuscriptLines: found?.map(x => x.line) ?? [], originalBinding: bi });

                    }

                }
            }
            const effective = Object.fromEntries(formKeys.map(([form, key]) => [form, amendment.resolve(b.cueId, form, key)]));
            if (formKeys.some(([form, key]) => effective[form] !== key))
                amendedBindings.push({ binding: bi, collection: b.collection, cue: b.cueId, sourceRecordingId: b.sourceRecordingId,
                    historical: b.candidateRecordingsByPriorForm, effective });
            for (const [si, slot] of b.originalSlots.entries()) {
                originalSlots++;
                for (const rate of rates) {
                    assert.deepEqual(slot.nativeFrames[rate], {
                        start: at(slot.earliestPermittedOnsetMs, rate), end: at(slot.exclusiveEndMs, rate),
                    }); originalRatePairs++;
                }
                for (const [oi, option] of slot.applicableOptions.entries()) {
                    originalOptions++;
                    const form = role === 'affirmation' ? 'collection' :
                        role === 'preparation' && option.draftForm === 'poetic' ? 'guided' : option.draftForm;
                    const recording = role === 'affirmation' ? affirmationKeys[collection] :
                        effective[option.draftForm];
                    assert(recording, refKey(b.cueId, bi, si, oi));
                    const selector = refKey(slot.journeyId, option.breath, slot.reservationId, form);
                    const value = voiceMap.get(selector) ?? { recording, refs: [], slot };
                    if (value.recording !== recording) throw new Error('Ambiguous projected mapping ' + selector);
                    assert.deepEqual(value.slot.nativeFrames, slot.nativeFrames);
                    value.refs.push([bi, si, oi]); voiceMap.set(selector, value);
                    for (const rate of rates) {
                        const variant = [option.breath, option.guidance, option.intention, option.register ?? '-', '1', '1'].join('/');
                        const frozen = old.get(refKey(slot.journeyId, rate, variant));
                        assert(frozen, variant);
                        const reservation = frozen.score.reservations.find(x => x.id === slot.reservationId);
                        assert(reservation && reservation.start_frame === slot.nativeFrames[rate].start &&
                            reservation.end_frame === slot.nativeFrames[rate].end, refKey(b.cueId, slot.reservationId, variant));
                        oldPlacementsVerified++;
                    }
                }
            }
            authoredChecks.push({ index: bi, cue: b.cueId, collection: b.collection, id: b.sourceRecordingId });
        }
        assert.deepEqual([originalSlots, originalOptions, originalRatePairs], [443, 4368, 886]);
        const uniqueTotals = proposal.recordings.reduce((a, x) => [a[0] + words(x.spokenText), a[1] + chars(x.spokenText)], [0, 0]);
        assert.deepEqual(uniqueTotals, [3175, 19639]);
        const recordingChecks = new Map();
        for (const r of proposal.recordings) {
            const row = csvByKey.get(r.recordingKey);
            assert(row?.role === r.semanticRole && normalize(row.spoken_text) === normalize(r.spokenText) && row.delivery_tags === r.deliveryTags,
                r.recordingKey);
            const planned = Math.ceil(words(r.spokenText) * 60000 / 85) + (r.semanticRole.startsWith('prep.affirmation.') ? 10000 : 2000) + 1200;
            assert.equal(planned, r.planningMsAt85Wpm, r.recordingKey);
            assert.equal(+row.planning_ms, planned);
            assert.equal(+row.words, words(r.spokenText)); assert.equal(+row.characters, chars(r.spokenText));
            const prompt = [r.deliveryTags, r.spokenText].filter(Boolean).join(' ');
            recordingChecks.set(r.recordingKey, { planned, prompt, providerPromptCharacters: chars(prompt) });
        }

        assert.deepEqual(manuscriptConflicts, []);
        for (const r of amendment.mapping.values())
            recordingChecks.set(r.recordingKey, { planned: r.planningMsAt85Wpm, prompt: r.deliveryTags + ' ' + r.spokenText,
                providerPromptCharacters: chars(r.deliveryTags + ' ' + r.spokenText) });
        const newRecords = new Map([...amendment.mapping.values()].map(row => [row.recordingKey, row]));
        const groups = [], placements = [], byRecording = new Map(), invalid = [], replacementCounts = new Map();
        let priorDigestsVerified = 0, warmthQuietWindowsVerified = 0;
        const counts = { perRate: { 44100: 0, 48000: 0 }, combinations: 0, intervalChecks: 0, voiceOccurrences: 0,
            phaseBowlOccurrences: 0, clockOccurrences: 0, noteOccurrences: 0, maxReservations: 0 };
        const all = createHash('sha256');
        const consent = await json(join(repo, 'src/features/focus-practice/catalog-data.json'));
        const gated = new Set(consent.entries.filter(x => x.consent.required_on_each_launch).map(x => x.id));
        for (const program of programs) for (const rate of rates) {
            const registers = program.collection === 'living-substrate' ? ['plain', 'poetic'] : [undefined];
            for (const register of registers) for (const breath of ['natural', '5-5', '4-4-6', '4-7-8'])
            for (const softFelt of breath === 'natural' ? [false] : [false, true])
            for (const prepGuidance of proposal.candidatePreparation.prepGuidance)
            for (const journeyGuidance of proposal.candidatePreparation.journeyGuidance)
            for (const affirmationMode of proposal.candidatePreparation.affirmationMode) {
                const options = { breath, prepGuidance, journeyGuidance, affirmationMode, softFelt,
                    ...(register ? { register } : {}) };
                const variants = [], group = groups.length, currentPlacements = [];
                const eligibility = { pilotConsentEachLaunch: gated.has(program.id), breathHoldOptIn: ['4-4-6', '4-7-8'].includes(breath),
                    releaseGate: program.collection === 'living-substrate' ? 'engineering-only' : 'preview-rollout' };
                for (const privateHum of [false, true]) for (const prepSignals of [false, true]) {
                    const full = { ...options, privateHum, prepSignals };
                    const base = independentBase(full);
                    const key = [base.breath, base.guidance, base.intent, register ?? '-', '1', '1'].join('/');
                    const frozen = old.get(refKey(program.id, rate, key));
                    const { descriptor, score } = await bindIndependent(frozen.launch, frozen.score, full, digest);
                    const prior = await bindIndependent(frozen.launch, frozen.score, full, digest, priorSupplementalScoreVersion);
                    const priorGroup = earlier.groups[group];
                    assert.equal(priorGroup.template, program.id);
                    assert.equal(priorGroup.rate, rate);
                    assert.equal(priorGroup.variants[variants.length].sha256, prior.descriptor.supplementalSha256);
                    priorDigestsVerified++;
                    if (program.id === 'living-substrate.warmth-returns') {
                        for (const [start, end] of [[989, 1079], [1120, 1320]]) {
                            assert(!score.reservations.some(r => r.start_frame < end * rate && r.end_frame > start * rate));
                            warmthQuietWindowsVerified++;
                        }
                        assert.equal(score.stages.find(s => s.role === 'reorientation').start_frame, 1320 * rate);
                        assert.equal(score.stages.find(s => s.role === 'return').start_frame, 1340 * rate);
                        assert.equal(score.frames, 1500 * rate);
                    }
                    assert(score.acoustic === frozen.score.acoustic && score.stages === frozen.score.stages);
                    assert.deepEqual(score.protected, [465 * rate, 555 * rate]); assert.equal(score.frames, program.rates[rate].frames);
                    counts.perRate[rate]++; counts.combinations++; counts.maxReservations = Math.max(counts.maxReservations, score.reservations.length);
                    counts.intervalChecks += score.reservations.length;
                    counts.phaseBowlOccurrences += score.reservations.filter(r => r.bus === 'bowl').length;
                    counts.noteOccurrences += score.reservations.filter(r => r.bus === 'note').length;
                    const clock = score.reservations.filter(r => r.bus === 'breath_clock');
                    counts.clockOccurrences += clock.length;
                    assert.equal(clock.filter(r => r.id.endsWith('-inhale')).length, { natural: 0, '5-5': 20, '4-4-6': 15, '4-7-8': 4 }[breath]);
                    for (const note of score.reservations.filter(r => r.bus === 'note'))
                        assert(clock.some(phase => phase.id + '.note' === note.id && phase.start_frame === note.start_frame &&
                            phase.end_frame >= note.end_frame));
                    const affirmations = score.reservations.filter(r => r.id === 'affirmation-guide');
                    assert.equal(affirmations.length, Number(affirmationMode === 'collection'));
                    if (affirmations.length) assert.deepEqual([affirmations[0].start_frame, affirmations[0].end_frame], [732 * rate, 810 * rate]);
                    const voice = [];
                    for (const slot of score.reservations.filter(r => r.bus === 'voice')) {
                        const kind = voiceRole(slot, rate);
                        const form = kind === 'affirmation' ? 'collection' : kind === 'preparation' ? prepGuidance :
                            journeyGuidance === 'guided' && register === 'poetic' ? 'poetic' : journeyGuidance;
                        const matched = voiceMap.get(refKey(program.id, breath, slot.id, form));
                        if (!matched) {
                            invalid.push({ template: program.id, rate, options: full, reservation: slot.id, key: matched?.recording ?? null });
                            continue;
                        }
                        assert.equal(slot.end_frame, matched.slot.nativeFrames[rate].end);
                        const replacement = newRecords.get(matched.recording);
                        if (replacement) {
                            assert.deepEqual([slot.start_frame, slot.end_frame], replacement.amendment.windowMs.map(ms => at(ms, rate)));
                            const count = refKey(matched.recording, rate);
                            replacementCounts.set(count, (replacementCounts.get(count) ?? 0) + 1);
                        }
                        const planned = recordingChecks.get(matched.recording).planned;
                        const reservationFrames = slot.end_frame - slot.start_frame;
                        const margins = { leading: at(200, rate), trailing: at(350, rate), duck: at(650, rate), postEffect: 0 };
                        const usableDryFrames = reservationFrames - margins.duck;
                        const usableSpokenFrames = usableDryFrames - margins.leading - margins.trailing;
                        const marginFrames = reservationFrames - at(planned, rate);
                        assert(marginFrames >= 0, refKey(program.id, slot.id, form));
                        if (kind === 'affirmation') assert.equal(matched.recording, affirmationKeys[program.collection]);
                        voice.push(matched.recording);
                        if (!privateHum && !prepSignals) {
                            const pid = placements.length;
                            placements.push({ id: pid, group, key: matched.recording, reservation: slot.id,
                                nativeStart: slot.start_frame, nativeEnd: slot.end_frame, margins, usableDryFrames, usableSpokenFrames,
                                marginFrames, oldPlacementReferences: matched.refs });
                            currentPlacements.push(pid);
                            const data = byRecording.get(matched.recording) ?? [];
                            data.push(pid); byRecording.set(matched.recording, data);
                        }
                    }
                    counts.voiceOccurrences += voice.length;
                    all.update(canonicalJson({ template: program.id, rate, identity: descriptor.supplementalSha256, voice }) + '\n');
                    variants.push({ privateHum, prepSignals, sha256: descriptor.supplementalSha256 });
                }
                groups.push({ group, template: program.id, collection: program.collection, rate, ...options, eligibility,
                    variants, placements: currentPlacements });
            }
        }
        assert.equal(counts.combinations, 27216);
        assert.equal(invalid.length, 0, JSON.stringify(invalid.slice(0, 4)));
        const queue = amendment.active.map(r => {
            const references = byRecording.get(r.recordingKey) ?? [];
            const limiting = references.map(id => placements[id]).sort((a, b) =>
                a.marginFrames / groups[a.group].rate - b.marginFrames / groups[b.group].rate || a.id - b.id)[0];
            const budgets = Object.fromEntries(rates.filter(rate => references.some(id => groups[placements[id].group].rate === rate))
                .map(rate => [rate, Math.min(...references.filter(id => groups[placements[id].group].rate === rate).map(id => placements[id].usableDryFrames))]));
            return { ...r, ...recordingChecks.get(r.recordingKey), eligible: !!limiting,
                exclusion: limiting ? null : 'No reachable verified binding.',
                placements: references, minimumDryFrames: budgets, limitingPlacement: limiting?.id ?? null,
                minimumMarginMs: limiting ? limiting.marginFrames * 1000 / groups[limiting.group].rate : null,
                recordingStatus: 'unrecorded; engineering estimate only',
                risks: [limiting && limiting.marginFrames / groups[limiting.group].rate < 2 && 'less than 2 s estimated margin',
                    /\bCoinviduation\b/.test(r.spokenText) && 'confirm approved pronunciation in the take'].filter(Boolean),
                pronunciation: amendment.pronunciation.filter(({ written, scope }) => !scope.startsWith('legacy') && r.spokenText.includes(written)),
            };
        });
        const reachable = queue.filter(x => x.eligible);
        const ineligible = queue.filter(x => !x.eligible);
        assert.equal(ineligible.length, 0);
        assert.equal(new Set(queue.map(r => r.recordingKey)).size, proposal.recordings.length - amendment.superseded.size + amendment.mapping.size);
        assert.equal(replacementCounts.size, amendment.mapping.size * rates.length);
        assert(queue.every(r => !/\bREBAL\b/i.test(r.spokenText)));
        const status = 'eligible-for-architecture-review; no production authorization';
        const normalizedDigest = all.digest('hex');
        await emit('INPUT_PROVENANCE.json', { inputs: inputFiles, authorshipManifest: members,
            amendment: { source: 'https://drive.google.com/file/d/19Kb_bXpztvms1lCrk-_6cO3b16wKdQpM/view', sha256: amendmentHash,
                bytesVerified: true, sourceFormat: 'stored text/markdown; no export or normalization before SHA-256' },
            methodologyManifest: 'No internal checksum manifest provided; exact ZIP SHA-256 verified.',
            precedence: ['accepted code and frozen transport', 'editorial amendment v0.2 (limited language and binding delta)', 'approved authorship v0.1', 'governing methodology and explicit preflight rules', 'historical comparison'],
            baseline: 'f36d169ff910291e4de36bae2f058e7b9d58f3bc', programPins, oldTransportPinsVerified: old.size });
        await emit('SUPPLEMENTAL_SCORE_VALIDATION.json', { status, counts, normalizedDigest, groups: groups.length, distinctPlacementRows: placements.length,
            original: { rows: authoredChecks.length, originalSlots, originalOptions, originalRatePairs, oldPlacementsVerified, totals: uniqueTotals },
            wordingNormalization: 'CRLF to LF; trim Markdown section separators only. Retain paragraph breaks and all characters inside speech.',
            scoreVersion: supplementalScoreVersion, priorDigestsVerified, warmthQuietWindowsVerified, replacementCounts: Object.fromEntries(replacementCounts),
            manuscriptConflicts, excluded: ineligible.map(r => ({ key: r.recordingKey, role: r.semanticRole, why: r.exclusion })),
            storedFinalVoicePacks: 0, priorRecordingsSubstituted: 0, phaseMarkers, reachable: reachable.length,
            affirmationEstimateMs: { focusPractice: 66259, livingSubstrate: 72612 },
            methodologyEarlierEstimateMs: { focusPractice: 64259, livingSubstrate: 70612 },
            consent: 'Separate authorization gate for hold rhythms and preview pilots. Rejected states are not playable schedule variants.',
        });
        await emit('PRODUCTION_PLACEMENT_MAP.json', { schema: 'bbw.narration-placement-preflight/1.1.0', normalizedDigest,
            groups, placements, originalBindings: proposal.bindings, amendedBindings });
        const batch = earlierQueue.recommendedSmallBatch.map(prior => {
            const current = reachable.find(r => r.recordingKey === prior.key);
            assert(current && current.semanticRole === prior.role && current.minimumMarginMs === prior.minimumMarginMs, prior.key);
            return { ...prior, limitingPlacement: current.limitingPlacement };
        });
        const activeWords = queue.reduce((sum, row) => sum + row.wordCount, 0);
        const activeCharacters = queue.reduce((sum, row) => sum + row.characterCount, 0);
        await emit('BBW_PHASE_5E_2B_3_EDITORIAL_AMENDMENT_v0_2.json', { schema: 'bbw.editorial-amendment/1.0.0', sourceSha256: amendmentHash,
            pronunciation: amendment.pronunciation, changes: amendment.rows,
            effectiveRecordings: [...amendment.mapping.values()].map(row => ({ recordingKey: row.recordingKey, supersedes: row.supersedes, ...row.amendment })) });
        await emit('BBW_CORRECTED_RECORDING_INVENTORY.json', { schema: 'bbw.narration-recording-inventory/1.1.0',
            sourceSha256: amendmentHash, pronunciation: amendment.pronunciation,
            active: amendment.active, superseded: amendment.archival });
        const amendedDirections = new Map(amendedBindings.map(row => {
            const direction = row.cue === 'ls.warmth-returns.10.0' ? 'Establish the Four Still Winds before the protected 16:29–17:59 interval.' :
                row.cue === 'ls.warmth-returns.10.134' ? 'Establish reduced restart and Remembrance before the existing quiet rehearsal.' :
                    'Resonant Field. Keep the shared, nonvisual circulating-field method and fixed preparation reservations.';
            return [refKey(row.collection, row.sourceRecordingId), direction];
        }));
        const headers = Object.keys(audit[0]);
        await writeFile(join(evidence, 'CUE_DIRECTION_AUDIT_WORKING_v0_2.csv'), toCsv([
            [...headers, 'editorial_amendment'],
            ...audit.map(row => {
                const direction = amendedDirections.get(refKey(row.collection, row.source_recording_id));
                return [...headers.map(col => col === 'new_semantic_direction' && direction ? direction : row[col]),
                    direction ? 'v0.2 applied; see amendedBindings in placement map' : 'unchanged'];
            }),
        ]));
        await writeFile(join(evidence, 'METHODOLOGY_OVERLAY_v0_2.md'), [
            '# Breathward methodology overlay · editorial amendment v0.2',
            '',
            'Governing source is the byte-verified editorial amendment bundled alongside this overlay. The original methodology archive remains authoritative outside this limited delta.',
            '',
            '- The shared 09:30–12:00 phase is **Resonant Field**. Use a personally chosen imagined circulating field through attention and intention. Imagery, feeling or intention can give it form. It carries no claim of physical shielding or required sensation.',
            '- Keep the bowl at 09:30–09:36 and voice at 09:36–10:25 in the new score. Guided and Familiar share wording across collections and rates. Independent leaves this phase unvoiced.',
            '- Warmth Returns uses distinct Guided/Plain and Poetic cues at 15:47 and 18:01. Familiar is shared across registers. Off is silent. Preserve the Four Still Winds interval, quiet rehearsal, 22:00 reorientation and 22:01 return cue.',
            '- Use the approved pronunciation metadata for Coinviduation. The historic REBAL pronunciation is retained for reference only. Keep pronunciation controls separate from the exact written narration.',
            '- Preserve canonical affirmations and their 10-second paragraph pause allowance. Source timing, IDs and authored acoustic programs are unchanged.',
            '',
            '[Exact governing Markdown](BBW_PHASE_5E_2B_3_EDITORIAL_AMENDMENT_v0_2.md) · [Machine-readable amendment](BBW_PHASE_5E_2B_3_EDITORIAL_AMENDMENT_v0_2.json)',
            '',
        ].join('\n'));
        await emit('BBW_PHASE_5E_2B_5_PRODUCTION_QUEUE.json', { schema: 'bbw.narration-production-queue-preview/1.1.0', status, normalizedDigest,
            narrator: proposal.narrator, trustedManifest: false, total: queue.length, reachable: reachable.length, ineligible: ineligible.length,
            amendmentSha256: amendmentHash, pronunciation: amendment.pronunciation, superseded: amendment.archival,
            totals: { words: activeWords, spokenCharacters: activeCharacters, taggedPromptCharacters: queue.reduce((a, b) => a + b.providerPromptCharacters, 0),
                reachablePromptCharacters: reachable.reduce((a, b) => a + b.providerPromptCharacters, 0),
                reachablePlanningSeconds: reachable.reduce((a, b) => a + b.planned, 0) / 1000 },
            recommendedSmallBatch: batch, recordings: queue });
        await writeFile(join(evidence, 'BBW_PHASE_5E_2B_5_PRODUCTION_QUEUE.csv'), toCsv([
            ['recording_key', 'role', 'eligible', 'words', 'spoken_characters', 'tagged_prompt_characters', 'planned_ms', 'limit_ms',
                'dry_frames_44100', 'dry_frames_48000', 'limiting_placement', 'delivery_tags', 'spoken_text', 'exclusion', 'risks', 'supersedes', 'pronunciation'], 
            ...queue.map(r => [r.recordingKey, r.semanticRole, r.eligible, r.wordCount, r.characterCount, r.providerPromptCharacters, r.planned,
                r.minimumMarginMs, r.minimumDryFrames[44100], r.minimumDryFrames[48000], r.limitingPlacement, r.deliveryTags,
                r.spokenText, r.exclusion, r.risks.join('; '), r.supersedes,
                r.pronunciation.map(hint => hint.written + ' = ' + hint.pronunciation).join('; ')]),
        ]));
        console.log(JSON.stringify({ status, counts, groups: groups.length, placements: placements.length, eligible: reachable.length,
            blocked: ineligible.length, superseded: amendment.superseded.size, replacements: amendment.mapping.size, priorDigestsVerified,
            warmthQuietWindowsVerified, manuscriptConflicts, normalizedDigest, oldTransportPins: old.size }));
    } finally { await app.close(); }
}
await run();
