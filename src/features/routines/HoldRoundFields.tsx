import type { RoutineStage } from '../../types/domain';

export type HoldRound = Extract<RoutineStage, {kind:'hormesis-round'|'power-round'}>;
export const holdRoundSafety = 'Rapid breathing or holding your breath can cause dizziness or fainting. Practice seated or lying down, away from water, driving and machinery. The timer is an upper limit, not a goal; breathe sooner or stop if you feel lightheaded or uncomfortable.';
export function newHoldRound(id:string, kind:HoldRound['kind']):HoldRound {
    return kind==='power-round'
        ? {id,kind,presetId:kind,intervalSeconds:4,cycles:15,retentionSeconds:30}
        : {id,kind,presetId:kind,intervalSeconds:4,cycles:20,retentionSeconds:60};
}
export function HoldRoundFields({block,index,onChange,disabled=false}:{block:HoldRound;index:number;onChange:(block:HoldRound)=>void;disabled?:boolean}) {
    const prefix='Block '+(index+1)+' ';
    const power=block.kind==='power-round';
    return <>
        <label className="field"><span>{prefix}inhale / exhale interval</span><select value={block.intervalSeconds} disabled={disabled} onChange={event=>onChange({...block,intervalSeconds:Number(event.target.value) as HoldRound['intervalSeconds']})}>{[1,2,3,4].map(seconds=><option key={seconds} value={seconds}>{seconds} {seconds===1?'second':'seconds'} each</option>)}</select></label>
        <label className="field"><span>{prefix}breaths per round</span><select value={block.cycles} disabled={disabled} onChange={event=>{const n=Number(event.target.value);onChange(power?{...block,cycles:n as 15|20}:{...block,cycles:n as 20|30|40});}}>{(power?[15,20]:[20,30,40]).map(cycles=><option key={cycles} value={cycles}>{cycles}</option>)}</select></label>
        <label className="field"><span>{prefix}optional hold after {power?'inhale':'exhale'}</span><select value={block.retentionSeconds} disabled={disabled} onChange={event=>{const n=Number(event.target.value);onChange(power?{...block,retentionSeconds:n as 30|45|60}:{...block,retentionSeconds:n as 60|90|120});}}>{(power?[30,45,60]:[60,90,120]).map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}</select></label>
        <p className="muted">{power?'After the complete inhale/exhale cycles, a separate easy inhale leads into the optional hold. Release by exhaling gently, then breathe normally.':'The last exhale is 4 seconds. Release the optional hold by breathing in easily.'}</p>
    </>;
}
