import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MeditationChoices } from '../features/meditation/MeditationChoices';
import { PracticeLibrary } from '../features/library/PracticeLibrary';
import { QuickReset } from '../features/reset/QuickReset';
import { resetPlan, resetPractice } from '../features/reset/plan';
import { resolveEnvironment } from '../meditation/environment';
import { defaultPreferences } from '../settings/preferences';
import { compileStages, type PracticeConfig } from '../session/config';

it('opens three clear choices directly from the Meditation tab', () => {
    const onMeditate = vi.fn();
    const { unmount } = render(<PracticeLibrary category="all" onCategory={vi.fn()} favorites={[]} onFavorite={vi.fn()}
        onOpen={vi.fn()} onMeditate={onMeditate}/>);
    fireEvent.click(screen.getByRole('tab', { name: 'Meditation' }));
    expect(onMeditate).toHaveBeenCalledOnce();
    expect(screen.queryByText('Open meditation library')).not.toBeInTheDocument();
    unmount();

    const legacy = vi.fn(), journey = vi.fn();
    const rows = (prefix:string) => Array.from({length:6}, (_,i)=>({id:prefix+i,title:prefix+i,durationMs:1800000}));
    render(<MeditationChoices onChoose={vi.fn()} onBack={vi.fn()} onLegacy={legacy} onJourney={journey}
        focus={rows('Focus')} living={rows('Living')}/>);
    const list = within(screen.getByRole('region', { name: 'Meditation' }));
    expect(list.getAllByRole('heading', {level:2}).map(h=>h.textContent)).toEqual(['Legacy','Focus Practice','Living Substrate']);
    expect(list.getAllByRole('button', {name:/ min/})).toHaveLength(14);
    fireEvent.click(list.getByRole('button', {name:/Beyond the Familiar/}));
    expect(legacy).toHaveBeenCalledWith('beyond');
    fireEvent.click(list.getByRole('button', {name:/Focus3/}));
    fireEvent.click(list.getByRole('button', {name:/Living5/}));
    expect(journey.mock.calls).toEqual([['focus-practice','Focus3'],['living-substrate','Living5']]);
});

it('uses natural breathing and quiet Focus 10 when two strong feelings are selected', async () => {
    const prefs = defaultPreferences();
    const start = vi.fn(async (_config: PracticeConfig) => {});
    render(<QuickReset preferences={prefs} disabled={false} onStart={start} onBack={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Anxious' }));
    fireEvent.click(screen.getByRole('button', { name: 'Angry' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'How strong is it right now?' }), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'See my reset' }));
    expect(screen.getByLabelText('Breathing practice')).toHaveValue('natural');
    expect(screen.queryByLabelText('Guide my breathing')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Focus 10/)).toBeChecked();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start reset' })); });
    const config = start.mock.lastCall?.[0];
    if (!config) throw new Error('Expected a reset to start');
    expect(JSON.stringify(config)).not.toMatch(/anxious|angry|intensity/);
    expect(compileStages(config).map(stage => stage.phase)).toEqual(['natural-settling', 'block-transition', 'natural-settling', 'block-transition', 'natural-settling', 'block-transition', 'meditation']);
    expect(resolveEnvironment(config, prefs).blocks.rest?.acoustic).toMatchObject({ scene: 'r21-10' });
});

it('offers a hold-free option for a lighter urge and supports silent breath counting', () => {
    const prefs = defaultPreferences();
    const plan = resetPlan(['craving'], 4);
    const paced = resetPractice(plan, prefs, plan.breath, true);
    expect(compileStages(paced).filter(stage => stage.phase === 'inhale' || stage.phase === 'exhale')).toHaveLength(42);
    expect(compileStages(paced).some(stage => stage.phase.startsWith('hold'))).toBe(false);
    expect(resolveEnvironment(paced, prefs).blocks.rest?.acoustic).toMatchObject({ scene: 'r21-12' });
    const quiet = resetPractice(plan, prefs, 'natural', false);
    expect(compileStages(quiet)[0].phase).toBe('natural-settling');
    expect(resolveEnvironment(quiet, prefs).blocks.rest).toMatchObject({ source: 'none', texture: 'off', opening: 'off', closing: 'off' });
    expect(resetPlan([], undefined).breath).toBe('natural');
});
