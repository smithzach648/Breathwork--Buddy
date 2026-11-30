import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const warmCues = ['ls.warmth-returns.10.0', 'ls.warmth-returns.10.134'];
export const sharedField = 'shared prep.space';
const normalizedCue = cue => /^\b(?:r3|ls)\.prep\.space$/.test(cue) ? sharedField : cue;
const normalizedForm = (cue, form) => cue === sharedField && form === 'poetic' ? 'guided' : form;
const digest = value => createHash('sha256').update(value).digest('hex');
const countWords = text => text.trim().split(/\s+/u).length;
const countChars = text => Array.from(text).length;
const pronunciation = [
    { written: 'Resonant Field', pronunciation: 'Ordinary English', scope: 'new authored preparation' },
    { written: 'Coinviduation', pronunciation: 'co-in-vid-you-AY-shun', scope: 'two syllables in co-in; stress AY' },
    { written: 'REBAL', pronunciation: 'REE-ball', scope: 'legacy/reference only' },
];

function section(body, heading) {
    const position = body.indexOf(heading);
    assert(position !== -1, heading);
    const start = position + heading.length;
    const after = body.slice(start);
    const next = /^#{1,3} /m.exec(after);
    return { start, end: start + (next?.index ?? after.length), content: after.slice(0, next?.index ?? after.length) };
}

function replaceSpeech(body, heading, row, priorText) {
    const part = section(body, heading);
    const label = '**' + row.form[0].toUpperCase() + row.form.slice(1) + '**\n\n';
    const from = label + priorText + '\n\n';
    assert.equal(part.content.split(from).length, 2, heading + ' ' + row.form);
    return body.slice(0, part.start) + part.content.replace(from, () => label + row.text + '\n\n') + body.slice(part.end);
}

export function readEditorialAmendment(markdown, proposal, shared, living) {
    const normalized = markdown.replaceAll('\r\n', '\n');
    const appendix = /^\x60\x60\x60json\n([\s\S]*?)\n\x60\x60\x60/m.exec(normalized);
    assert(appendix, 'Approved machine-readable amendment is missing.');
    const rows = JSON.parse(appendix[1]);
    const mapping = new Map();
    const old = new Map(proposal.recordings.map(row => [row.recordingKey, row]));
    for (const row of rows) {
        const { cue, form, oldKey, text, windowMs, estimateMs, marginMs, deliveryTags } = row;
        const allowed = warmCues.includes(cue) ? ['guided', 'poetic', 'familiar'] : cue === sharedField ? ['guided', 'familiar'] : [];
        assert(allowed.includes(form));
        const previous = old.get(oldKey);
        const sourceReferences = previous.sourceReferences.filter(ref =>
            normalizedCue(ref.cueId) === cue && normalizedForm(cue, ref.priorForm) === form);
        assert(sourceReferences.length, cue + ' ' + form);
        assert.equal(row.words, countWords(text));
        assert.equal(estimateMs, Math.ceil(row.words * 60000 / 85) + 3200);
        assert.equal(marginMs, windowMs[1] - windowMs[0] - estimateMs);
        const heading = cue === sharedField ? '## 2. Resonant Field' : '### ' + cue + ' ';
        const sectionText = section(normalized, heading).content;
        const marker = '**' + form[0].toUpperCase() + form.slice(1) + '**\n\n';
        assert.equal(sectionText.split(marker)[1]?.split('\n\nSupersedes ')[0], text, cue + ' ' + form);
        assert.notEqual(previous.spokenText, text);
        const key = 'bbw.elder.authorship.v3.' + digest(JSON.stringify([cue, form, text, deliveryTags])).slice(0, 20);
        assert(!old.has(key) && !mapping.has(cue + '|' + form));
        const rec = { ...previous, recordingKey: key, spokenText: text, wordCount: row.words, characterCount: countChars(text),
            planningMsAt85Wpm: estimateMs, minimumCandidateReservationMs: windowMs[1] - windowMs[0],
            deliveryTags, sourceReferences, scriptVersion: 'authorship-v0.1+editorial-amendment-v0.2',
            supersedes: oldKey, amendment: { cue, form, windowMs, estimateMs, marginMs } };
        mapping.set(cue + '|' + form, rec);
        if (cue === sharedField) shared = replaceSpeech(shared, '## space\n', row, previous.spokenText);
        else {
            const header = living.split('\n').find(line => line.startsWith('### ') && line.endsWith(' · ' + cue));
            living = replaceSpeech(living, header + '\n', row, previous.spokenText);
        }
    }
    assert.deepEqual([...mapping.keys()].sort(), [...warmCues.flatMap(cue => ['guided','poetic','familiar'].map(form => cue + '|' + form)),
        sharedField + '|guided', sharedField + '|familiar'].sort());
    assert.equal(new Set([...mapping.values()].map(row => row.recordingKey)).size, mapping.size);
    const superseded = new Set(rows.map(row => row.oldKey));
    const active = [...proposal.recordings.filter(row => !superseded.has(row.recordingKey)), ...mapping.values()];
    const resolve = (cueId, form, priorKey) => {
        const cue = normalizedCue(cueId);
        const replacement = mapping.get(cue + '|' + normalizedForm(cue, form));
        if (replacement) assert.equal(replacement.supersedes, priorKey);
        else assert(!superseded.has(priorKey), cueId + ' ' + form + ' ' + priorKey);
        return replacement?.recordingKey ?? priorKey;
    };
    return { active, rows, shared: shared.replace('09:30–12:00 REBAL', '09:30–12:00 Resonant Field'), living, pronunciation,
        resolve, superseded, mapping,
        archival: proposal.recordings.filter(row => superseded.has(row.recordingKey)).map(recording => ({
            ...recording, eligible: false, status: 'superseded; provenance only',
            replacedBy: [...mapping.values()].filter(row => row.supersedes === recording.recordingKey).map(row => row.recordingKey),
        })) };
}
