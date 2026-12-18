import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { QuickReset } from '../features/reset/QuickReset';
import { resetCue, resetPlan, resetPractice } from '../features/reset/plan';
import { defaultPreferences } from '../settings/preferences';
import { createSnapshot } from '../session/config';
import { DeterministicSessionEngine } from '../session/engine';

const prefs = defaultPreferences();
const plan = resetPlan(['angry'], 4);
for (const rhythm of ['short', 'even', 'easy-exhale', 'natural'] as const) {
    for (const sound of [true, false]) {
        it('runs five full minutes with ' + rhythm + ' and sound ' + sound, () => {
            const snapshot = createSnapshot(resetPractice(plan, prefs, rhythm, sound));
            expect(snapshot.plannedDurationSeconds).toBe(300);
            const stages = snapshot.stages;
            const cycles = {short: 28, even: 21, 'easy-exhale': 24, natural: 0}[rhythm];
            for (const phase of ['inhale', 'exhale']) {
                expect(stages.filter(stage => stage.phase === phase)).toHaveLength(cycles);
            }
            expect(stages.some(stage => stage.phase.includes('hold'))).toBe(false);
            expect(resetCue(stages[0], 30000)).toContain('exhale');
            expect(resetCue(stages.at(-1)!, 15000)).toContain('Look around');
            expect(stages.at(-1)?.meditationPolicy).toBe(sound ? 'custom' : 'silent');
        });
    }
}

function running() {
    let now = 0;
    const engine = new DeterministicSessionEngine({now: () => now}, {at: () => () => {}});
    engine.start(createSnapshot(resetPractice(plan, prefs, 'easy-exhale', true)));
    return {engine, advance(ms: number) { now += ms; engine.reconcile(); }};
}

for (const time of [5000, 31000, 34000, 37500, 220000, 260000]) {
    it('preserves the stage clock across a pause at ' + time, () => {
        const {engine, advance} = running();
        advance(time);
        const before = engine.getState();
        engine.pauseMeditation();
        advance(95000);
        expect(engine.getState().meditationPaused).toBe(true);
        engine.resumeMeditation();
        expect(engine.getState().remainingMs).toBe(before.remainingMs);
        expect(engine.getState().stageId).toBe(before.stageId);
        advance(299999 - time);
        expect(engine.getState().status).toBe('running');
        advance(1);
        expect(engine.getState().status).toBe('completed');
    });
}

it('stops while paused during a transition and ignores stale resumes', () => {
    const {engine, advance} = running();
    advance(31000);
    engine.pauseMeditation();
    engine.stop();
    engine.resumeMeditation();
    advance(400000);
    expect(engine.getState().status).toBe('cancelled');
});

it('leaves unrelated breathing routines unchanged', () => {
    const engine = new DeterministicSessionEngine({now: () => 0}, {at: () => () => {}});
    engine.start(createSnapshot({kind:'patterned',presetId:'box',durationSeconds:180}));
    engine.pauseMeditation();
    expect(engine.getState().meditationPaused).toBeFalsy();
});

it('lets the practitioner change rhythm without saving a check-in', async () => {
    const start = vi.fn(async () => {});
    render(<QuickReset preferences={prefs} disabled={false} onStart={start} onBack={vi.fn()}/>);
    fireEvent.click(screen.getByText('See my reset'));
    const rhythm = screen.getByLabelText('Breathing practice');
    expect(rhythm).toHaveValue('natural');
    fireEvent.change(rhythm, {target: {value: 'short'}});
    expect(screen.getByText(/Find your rhythm/)).toHaveTextContent('5:00');
    await act(async () => { fireEvent.click(screen.getByText('Start reset')); });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({
        routine: expect.objectContaining({stages: expect.arrayContaining([
            expect.objectContaining({inhaleSeconds: 3, exhaleSeconds: 3, cycles: 28}),
        ])}),
    }));
});
