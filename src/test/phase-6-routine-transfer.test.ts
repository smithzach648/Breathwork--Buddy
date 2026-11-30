import { expect, it } from 'vitest';
import { cyclePattern, createSnapshot } from '../session/config';
import { RoutineRepository } from '../routines/repository';
import { parseRoutine, serializeRoutine } from '../routines/portable';
import { BuddyDatabase } from '../storage/database';
import { templateRoutine } from '../routines/templates';
import { warmFoundation } from '../meditation/environment';
import { defaultPreferences } from '../settings/preferences';
import type { Routine } from '../types/domain';

const routine: Routine = {
    id: 'phase6-example', name: 'Portable evening', createdAt: '2026-10-09T12:00:00Z', updatedAt: '2026-10-09T12:00:00Z',
    description: 'Private working note', stages: [
        { id:'breathing', ...cyclePattern('box', 2) },
        { id:'settling', kind:'settling', presetId:'settling', durationSeconds:30 },
        { id:'rest', kind:'meditation', presetId:'meditation', durationSeconds:60, audioPolicy:'silent' },
    ],
};

it('transfers the ordered routine without identifiers, descriptions or history', () => {
    const text = serializeRoutine(routine);
    expect(text).not.toMatch(/Private working|createdAt|phase6-example|history/);
    const copy = parseRoutine(text);
    expect(copy.id).not.toBe(routine.id);
    expect(copy.stages.map(({ id: _id, ...stage }) => stage)).toEqual(routine.stages.map(({ id: _id, ...stage }) => stage));
    expect(createSnapshot({ kind:'routine', routine:copy }).plannedDurationSeconds)
        .toBe(createSnapshot({ kind:'routine', routine }).plannedDurationSeconds);
});

it('imports as a new routine and rejects an invalid version and stage before writing', async () => {
    const db = new BuddyDatabase('portable-tests-' + crypto.randomUUID());
    try {
        const repo = new RoutineRepository(db);
        await repo.save(routine);
        await expect(repo.importConfiguration(serializeRoutine(routine).replace('routine/1', 'routine/80'))).rejects.toThrow(/supported/);
        await expect(repo.importConfiguration(serializeRoutine(routine).replace('"box"', '"unknown"'))).rejects.toThrow();
        const [one, two] = await Promise.all([repo.importConfiguration(serializeRoutine(routine)), repo.importConfiguration(serializeRoutine(routine))]);
        expect([one.name, two.name].sort()).toEqual(['Portable evening (2)', 'Portable evening (3)']);
        expect(new Set((await repo.list()).map(r => r.id)).size).toBe(3);
        expect(await db.history.count()).toBe(0);
    } finally { await db.delete(); }
});

it('round-trips a supported sound recipe and rejects references to device-only media', () => {
    const source = { ...templateRoutine('custom'), foundation: warmFoundation(defaultPreferences()) };
    expect(parseRoutine(serializeRoutine(source)).foundation).toEqual(source.foundation);
    expect(() => serializeRoutine({ ...source, foundation: { ...source.foundation, source: 'local:missing' } })).toThrow(/device audio/);
});
