import {chooseAndroidJson,isAndroidApp,saveJson} from '../../platform/android';
import {AcousticSceneOptions} from '../../meditation/AcousticControls';
import {PracticeAudioControls} from '../practice/PracticeAudioControls';
import {hormesisConfig} from '../../session/hormesis';
import {HormesisDetails} from '../practice/HormesisDetails';
import {type MeditationChoice} from '../../meditation/acoustic-scenes';
import {chooseBlockSound,setBlockProgression} from '../../meditation/block-sound';
import {ProgressionEditor} from '../../meditation/ProgressionEditor';
import {RecipeEditor} from '../../meditation/RecipeEditor';
import {warmFoundation,recipeSummary} from '../../meditation/environment';
import {defaultPreferences,type Preferences} from '../../settings/preferences';
import type {PracticeRuntime} from '../../session/runtime';
import { useEffect, useState } from 'react';
import type { Routine, RoutineStage } from '../../types/domain';
import { cyclePattern,patterns, customDuration, validateConfig, type PatternId } from '../../session/config';
import { formatDuration } from '../../shared/format';
import { blockName, MAX_BLOCKS, MAX_NAME, newBlock, repairDraft, validateRoutine } from '../../routines/model';
import { routineRepository, type RoutineRepository } from '../../routines/repository';
import { maxRoutineFileBytes, serializeRoutine } from '../../routines/portable';

export function Routines({ onStart, onBack, repository = routineRepository, binauralSelected=false,preferences=defaultPreferences(),runtime }: { onStart: (id: string) => Promise<void>; onBack: () => void; repository?: RoutineRepository; binauralSelected?:boolean;preferences?:Preferences;runtime?:PracticeRuntime }) {
    const [rows, setRows] = useState<Routine[]>([]), [draft, setDraft] = useState<Routine>(), [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [deleting, setDeleting] = useState<string>(), [repair, setRepair] = useState(false);
    const [imported, setImported] = useState('');
    async function reload() { setRows(await repository.list()); setLoading(false); }
    useEffect(() => { let live = true; repository.list().then(rows => { if (live) { setRows(rows); setLoading(false); } }).catch(() => { if (live) { setError('Routines could not be read. Please try again.'); setLoading(false); } }); return () => { live = false; }; }, [repository]);
    async function action(work: () => Promise<unknown>, message: string) { setBusy(true); setError(''); try { await work(); } catch (error) { setError(`${message} ${error instanceof Error ? error.message : 'Please try again.'}`); } finally { setBusy(false); } }
    async function importFile(file: File) {
        if (file.size > maxRoutineFileBytes) throw new Error('This routine file is too large.');
        const routine = await repository.importConfiguration(await file.text());
        await reload();
        setImported(`Imported “${routine.name}”.`);
    }
    function exportConfig(row: Routine) {
        const filename = (row.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'breathward') + '.routine.json';
        return saveJson(filename, serializeRoutine(row));
    }
    function edit(row?: Routine) { let valid = true; try { if (row) validateRoutine(row); } catch { valid = false; } setDraft(row ? valid ? structuredClone(row) : repairDraft(row) : { ...repairDraft({}), stages: [newBlock()],foundation:warmFoundation(preferences) }); setRepair(!valid); setError(''); }
    function replace(index: number, block: RoutineStage) { if (draft) setDraft({ ...draft, stages: draft.stages.map((existing, i) => i === index ? block : existing) }); }
    function move(index: number, direction: number) { if (!draft) return; const blocks = [...draft.stages]; [blocks[index], blocks[index + direction]] = [blocks[index + direction], blocks[index]]; setDraft({ ...draft, stages: blocks }); }
    return <>
        <p className="eyebrow">YOUR PRACTICE, YOUR WAY</p><h1>{draft ? 'Build a routine' : 'My Routines'}</h1>
        {binauralSelected&&<p className="notice">Meditation blocks shorter than 10 minutes use masking and selected audio only. Longer blocks use your selected binaural layer. Silent blocks stay silent.</p>}
        {error && <p role="alert" className="notice">{error}</p>}
        {draft ? <form className="panel routine-editor" onSubmit={event => { event.preventDefault(); void action(async () => { await repository.save(draft); setDraft(undefined); await reload(); }, 'Your edits are still here. Saving failed.'); }}>
            {repair && <p className="notice" role="status">This record needs repair. Unsupported blocks have editable defaults. Review every block before saving.</p>}
            <label htmlFor="routine-name">Routine name</label><input id="routine-name" value={draft.name} maxLength={MAX_NAME} onChange={event => setDraft({ ...draft, name: event.target.value })} disabled={busy} />
            {draft.practiceAudio&&<PracticeAudioControls narration={preferences.practiceNarration} value={draft.practiceAudio} hormesis={draft.stages.some(b=>b.kind==='hormesis'||b.kind==='hormesis-round')} disabled={busy} onChange={practiceAudio=>setDraft({...draft,practiceAudio})}/>}
            <details><summary>Advanced lead-in sound</summary><h2>Sound from Start</h2><p className="muted">This sound accompanies the breathing and settling. Each customized meditation block can keep it or gently change the environment.</p><label htmlFor="routine-foundation">Routine lead-in sound</label><select id="routine-foundation" value={draft.foundation?'custom':'legacy'} onChange={e=>{runtime?.stopNoisePreview();setDraft({...draft,foundation:e.target.value==='legacy'?undefined:warmFoundation(preferences)});}}><option value="legacy">Keep existing background settings</option><option value="custom">Configure this routine</option></select>
            {draft.foundation?<RecipeEditor id="Lead-in" foundation recipe={draft.foundation} onChange={foundation=>setDraft({...draft,foundation})} preferences={preferences} runtime={runtime}/>:<p className="muted">Existing background choice is resolved at Start. Opening this editor does not change it. Choose Configure for Warm from Start.</p>}
            </details><h2>Blocks</h2><p className="muted">Breathing blocks include a short Marshall introduction before the notes. Meditation and natural settling need no breathing preparation. Blocks keep a quiet 3-second transition.</p>
            <ol className="routine-blocks">{draft.stages.map((block, index) => <li key={block.id}><fieldset disabled={busy}>
                <legend>Block {index + 1} · {blockName(block)}</legend>
                <label htmlFor={`type-${block.id}`}>Block {index + 1} practice</label>
                <select id={`type-${block.id}`} value={block.presetId} onChange={event => { const presetId = event.target.value; replace(index, presetId === 'custom-pattern' ? { id: block.id, kind: 'custom-pattern', presetId, inhaleSeconds: 4, holdInSeconds: 4, exhaleSeconds: 6, holdOutSeconds: 0, cycles: 5 } : presetId === 'hormesis-round' ? { id: block.id, kind: 'hormesis-round', presetId, intervalSeconds: 2, cycles: 20, retentionSeconds: 90 } : presetId === 'settling' ? { id: block.id, kind: 'settling', presetId, durationSeconds: 120 } : presetId === 'meditation' ? { id: block.id, kind: 'meditation', presetId: 'meditation', durationSeconds: 600, audioPolicy: 'defaults' } : presetId==='hormesis-foundation'||presetId==='hormesis-advanced'||presetId==='hormesis-two'?{id:block.id,...hormesisConfig(presetId==='hormesis-foundation'?'foundation':presetId==='hormesis-two'?'two':'advanced')}:presetId.startsWith('hormesis') ? { id: block.id, kind: 'hormesis', presetId: presetId as 'hormesis-60' | 'hormesis-progressive', intervalSeconds: block.kind === 'hormesis' ? block.intervalSeconds : 2, cycles: block.kind === 'hormesis' ? block.cycles : 30, retentions: presetId === 'hormesis-60' ? [60, 60, 60] : [60, 90, 90], recoveryHoldSeconds: 15 } : { id: block.id, ...cyclePattern(presetId as PatternId,block.kind==='patterned'?block.cycles??10:10) }); }}>
                    {Object.entries(patterns).map(([id, value]) => <option key={id} value={id}>Preset Pattern · {value.name}</option>)}<option value="custom-pattern">Custom Pattern</option><option value="hormesis-round">One Hormesis Round</option><option value="settling">Natural Settling</option><option value="meditation">Meditation</option><option value="hormesis-two">Hormesis · Two rounds</option><option value="hormesis-foundation">Hormesis · Foundation</option><option value="hormesis-advanced">Hormesis · Advanced</option><option value="hormesis-60">Legacy Hormesis Session · 60 / 60 / 60</option><option value="hormesis-progressive">Legacy Hormesis Session · 60 / 90 / 90</option>
                </select>
                {block.kind === 'custom-pattern' ? <>
                    {(['inhaleSeconds', 'holdInSeconds', 'exhaleSeconds', 'holdOutSeconds', 'cycles'] as const).map(field => {
                        const names = { inhaleSeconds: 'inhale seconds', holdInSeconds: 'hold after inhale seconds (0 = No hold)', exhaleSeconds: 'exhale seconds', holdOutSeconds: 'hold after exhale seconds (0 = No hold)', cycles: 'cycles' };
                        return <div key={field}><label htmlFor={`${field}-${block.id}`}>Block {index + 1} {names[field]}</label><input id={`${field}-${block.id}`} type="number" min={field.startsWith('hold') ? 0 : 1} max={field === 'cycles' ? 100 : 20} step="1" value={Number.isFinite(block[field]) ? block[field] : ''} onChange={event => replace(index, { ...block, [field]: event.target.value === '' ? NaN : Number(event.target.value) })}/></div>;
                    })}
                    <p className="muted">Whole seconds: inhale/exhale 1–20, holds 0–20; 1–100 cycles; maximum 30 minutes. Zero omits a hold.</p>
                    <p role="status">{blockName(block)} · {Number.isFinite(customDuration(block)) ? `${formatDuration(customDuration(block))} of breathing` : 'Enter every value'}. Hold after inhale: {block.holdInSeconds === 0 ? 'No hold' : `${block.holdInSeconds}s`}; hold after exhale: {block.holdOutSeconds === 0 ? 'No hold' : `${block.holdOutSeconds}s`}.</p>
                </> : block.kind === 'settling' ? <>
                    <label htmlFor={`settling-${block.id}`}>Block {index + 1} settling seconds</label><input id={`settling-${block.id}`} type="number" min="30" max="600" step="1" value={Number.isFinite(block.durationSeconds) ? block.durationSeconds : ''} onChange={event => replace(index, { ...block, durationSeconds: event.target.value === '' ? NaN : Number(event.target.value) })}/>
                    <p className="muted">30–600 whole seconds. Breathe naturally / settle. No paced breathing, hold or countdown. The next block begins automatically.</p>
                </> : block.kind === 'patterned' ? <><label htmlFor={`pattern-cycles-${block.id}`}>Block {index+1} breathing cycles</label><input id={`pattern-cycles-${block.id}`} type="number" min="1" max={Math.min(100,Math.floor(1800/patterns[block.presetId].seconds.reduce((a,b)=>a+b,0)))} step="1" value={block.cycles??''} placeholder="Choose whole cycles" onChange={e=>{const cycles=e.target.value===''?NaN:Number(e.target.value);replace(index,{...block,cycles,durationSeconds:cycles*patterns[block.presetId].seconds.reduce((a,b)=>a+b,0)});}}/><p className="muted">{block.cycles===undefined?`Saved time-based block: ${formatDuration(block.durationSeconds)}. Choose a cycle count to replace it with complete breaths.`:`${block.cycles} complete cycles · ${formatDuration(block.durationSeconds)} breathing + 25-second introduction.`}</p></> : block.kind === 'meditation' ? <>
                    {block.sound?.acoustic?.version!=='acoustic-environment.3'&&<><label htmlFor={`minutes-${block.id}`}>Block {index + 1} meditation minutes</label><input id={`minutes-${block.id}`} type="number" min="1" max="60" step="1" value={Number.isFinite(block.durationSeconds) ? block.durationSeconds / 60 : ''} onChange={event => replace(index, { ...block, durationSeconds: event.target.value === '' ? NaN : Number(event.target.value) * 60 })}/></>}
                    <label htmlFor={`policy-${block.id}`}>Block {index + 1} sound environment</label><select id={`policy-${block.id}`} value={block.audioPolicy==='defaults'?'defaults':block.audioPolicy==='silent'?'off':block.sound?.acoustic?.scene??'legacy'} onChange={e=>{runtime?.stopNoisePreview();replace(index,chooseBlockSound(block,e.target.value as MeditationChoice|'defaults',preferences));}}><option value="defaults">Use Meditation sound default</option><AcousticSceneOptions seconds={block.durationSeconds} progression/><option value="off">Silence, including signals</option><option value="legacy">Legacy masking / binaural</option></select>
                    {block.audioPolicy==='custom'&&block.sound?.acoustic?.version==='acoustic-environment.3'&&<ProgressionEditor value={block.sound.acoustic.progression} onChange={value=>{runtime?.stopNoisePreview();replace(index,setBlockProgression(block,value,preferences));}}/>}
                    {block.audioPolicy==='custom'&&block.sound&&<RecipeEditor hideScenePicker id={`Block ${index+1}`} seconds={block.durationSeconds} recipe={block.sound} onChange={sound=>replace(index,{...block,sound})} preferences={preferences} runtime={runtime}/>}

                </> : block.kind==='hormesis'&&block.protocolVersion==='hormesis.2'?<HormesisDetails config={block}/>: <>
                    <label htmlFor={`cadence-${block.id}`}>Block {index + 1} inhale / exhale interval</label><select id={`cadence-${block.id}`} value={block.intervalSeconds} onChange={event => replace(index, { ...block, intervalSeconds: Number(event.target.value) as 2 | 3 })}><option value="2">2 seconds each</option><option value="3">3 seconds each</option></select>
                    <label htmlFor={`cycles-${block.id}`}>Block {index + 1} breaths per round</label><select id={`cycles-${block.id}`} value={block.cycles} onChange={event => replace(index, { ...block, cycles: Number(event.target.value) as 20 | 30 | 40 })}>{[20, 30, 40].map(cycles => <option key={cycles}>{cycles}</option>)}</select>
                    <p className="muted">Recovery: inhale 4 seconds, hold 15, exhale 6, settle 3.</p>
                    {block.kind === 'hormesis-round' && <><label htmlFor={`target-${block.id}`}>Block {index + 1} retention target</label><select id={`target-${block.id}`} value={block.retentionSeconds} onChange={event => replace(index, { ...block, retentionSeconds: Number(event.target.value) as 60 | 90 })}><option value="60">60 seconds</option><option value="90">90 seconds</option></select><p className="muted">1 round · {block.cycles} breaths · {block.intervalSeconds}s inhale / exhale · {block.retentionSeconds}s optional target. Release whenever you wish; the target is an upper bound, not an obligation. Full Exhale lasts 4 seconds.</p></>}
                </>}
                {(() => { try { validateConfig(block); return null; } catch (error) { return <p role="alert" className="notice">Block {index + 1}: {error instanceof Error ? error.message : 'Invalid values.'}</p>; } })()}
                <div className="practice-actions"><button type="button" aria-label={`Move block ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>Move up</button><button type="button" aria-label={`Move block ${index + 1} down`} disabled={index === draft.stages.length - 1} onClick={() => move(index, 1)}>Move down</button><button type="button" aria-label={`Duplicate block ${index + 1}`} disabled={draft.stages.length >= MAX_BLOCKS} onClick={() => { const blocks = [...draft.stages]; blocks.splice(index + 1, 0, { ...structuredClone(block), id: crypto.randomUUID() }); setDraft({ ...draft, stages: blocks }); }}>Duplicate block</button><button type="button" aria-label={`Remove block ${index + 1}`} onClick={() => setDraft({ ...draft, stages: draft.stages.filter((_, i) => i !== index) })}>Remove</button></div>
            </fieldset></li>)}</ol>
            {draft.stages.some(block => block.kind === 'hormesis' || block.kind === 'hormesis-round') && <p className="muted">Rapid breathing and retention can cause dizziness or fainting. Practice seated or lying down; never in water, while driving, or anywhere fainting could cause injury. Release early and recover comfortably. Stop for dizziness, chest symptoms or significant discomfort. Retention is optional; meditation needs no hold.</p>}
            <div className="practice-actions"><button type="button" disabled={busy || draft.stages.length >= MAX_BLOCKS} onClick={() => setDraft({ ...draft, stages: [...draft.stages, newBlock()] })}>Add block</button><button className="primary" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save routine'}</button><button type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(''); }}>Cancel editing</button></div>
        </form> : <>
            <p className="intro">Combine familiar practices and save them on this device.</p>
            <button className="primary" disabled={busy} onClick={() => edit()}>Create routine</button>
            <details>
                <summary>Import a routine file</summary>
                {isAndroidApp ? <button type="button" disabled={busy} onClick={() => {
                    setImported('');
                    void action(async () => {
                        const file = await chooseAndroidJson();
                        if (file) await importFile(file);
                    }, 'Could not import the routine.');
                }}>Choose a Breathward routine</button> : <label>Choose a Breathward routine <input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) { setImported(''); void action(() => importFile(file), 'Could not import the routine.'); }
                }}/></label>}
                <p>Imported routines are saved as copies. Any sound set to use defaults follows this device’s settings.</p>
            </details>
            {imported && <p role="status">{imported}</p>}
            {loading ? <p>Loading routines…</p> : !rows.length ? <p>No saved routines yet.</p> : <ul className="routine-list">{rows.map((row, index) => {
                let issue = ''; try { validateRoutine(row); } catch (error) { issue = error instanceof Error ? error.message : 'Invalid routine.'; }
                const name = typeof row?.name === 'string' && row.name.trim() ? row.name : `Routine ${index + 1}`;
                return <li className="panel" key={row.id}><h2>{name}</h2>{issue ? <p className="notice" role="status">{issue}</p> : <p className="muted">{row.stages.length} {row.stages.length === 1 ? 'block' : 'blocks'}</p>}
                    {!issue&&row.foundation&&<p className="muted">From Start · {recipeSummary(row.foundation)}</p>}
                    {!issue && <button disabled={busy} onClick={() => void action(async () => exportConfig(row), 'Could not save the routine file.')}>Export routine file</button>}
                    {!issue&&row.stages.filter(b=>b.kind==='meditation').map(b=><p key={b.id} className="muted">Meditation · {b.audioPolicy==='silent'?'Silent':b.audioPolicy==='custom'&&b.sound?'Custom · '+recipeSummary(b.sound):'Inherited defaults, resolved at Start'}</p>)}
                    <div className="practice-actions"><button className="primary" disabled={busy || !!issue} aria-label={`Start ${name}`} onClick={() => void action(() => onStart(row.id), 'Routine could not start.')}>Start</button><button disabled={busy} aria-label={`Edit ${name}`} onClick={() => edit(row)}>Edit</button><button disabled={busy || !!issue} aria-label={`Duplicate ${name}`} onClick={() => void action(async () => { await repository.duplicate(row.id); await reload(); }, 'Duplicate could not be saved.')}>Duplicate</button><button disabled={busy} aria-label={`Delete ${name}`} onClick={() => setDeleting(row.id)}>Delete</button></div>
                    {deleting === row.id && <section className="notice" role="alertdialog" aria-label={`Delete ${name}?`}><p>Delete “{name}” from this device? Your previous History stays saved.</p><button disabled={busy} onClick={() => void action(async () => { await repository.remove(row.id); setDeleting(undefined); await reload(); }, 'Delete failed. Your routine is still saved.')}>Confirm delete</button> <button disabled={busy} onClick={() => setDeleting(undefined)}>Keep routine</button></section>}
                </li>;
            })}</ul>}
            <button onClick={onBack}>Back to Home</button>
        </>}
    </>;
}
