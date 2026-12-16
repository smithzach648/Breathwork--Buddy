import { carrierTrim } from '../carrier-trim';
import { createRenderer } from './kernel.mjs';
import { timerCheckpoint, timerProcessor, timerProgram } from './timer-program';
import type { R21SceneId } from '../../../meditation/acoustic-scenes';
import type { FocusProgression } from '../../../meditation/progression';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { port: MessagePort; constructor(options?: unknown) }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

type Mix = { warm: number; binaural: number };
const validMix = (mix: Mix): boolean => !!mix && [mix.warm,mix.binaural].every(x=>Number.isFinite(x)&&x>=0&&x<=1);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const u=clamp(x);return u*u*(3-2*u); };
const mixFrames = () => Math.round(sampleRate * .05);
const gateFrames = () => Math.round(sampleRate * .006);

/** Both kernels retain their sample positions for the whole timer, including across Focus boundaries and intentional pauses. */
class TimerSoundscape extends AudioWorkletProcessor {
    private readonly program: ReturnType<typeof timerProgram>;
    private readonly origin: number;
    private readonly entry: number;
    private readonly exit: number;
    private combined?: ReturnType<typeof createRenderer>;
    private tones?: ReturnType<typeof createRenderer>;
    private leftTones = new Float32Array(128);
    private rightTones = new Float32Array(128);
    private pos = 0;
    private rebuiltAt?: number;
    private stopped?: number;
    private paused = false;
    private gate = 1;
    private mix: Mix;
    private blend?: { from: Mix; to: Mix; at: number };

    constructor({processorOptions:o}:{processorOptions:{
        selection:R21SceneId|FocusProgression;seconds:number;origin:number;entrySeconds:number;returnSeconds:number;mix:Mix
    }}) {
        super();
        this.program=timerProgram(o.selection,sampleRate,o.seconds);
        if(!Number.isFinite(o.origin)||!Number.isFinite(o.entrySeconds)||o.entrySeconds<.05||
            o.entrySeconds>30||!Number.isFinite(o.returnSeconds)||o.returnSeconds<.05||
            o.returnSeconds>30||!validMix(o.mix))throw new Error('Invalid timer sound options.');
        this.origin=Math.round(o.origin*sampleRate);
        this.entry=Math.round(o.entrySeconds*sampleRate);
        this.exit=Math.round(o.returnSeconds*sampleRate);
        this.mix=o.mix;
        this.port.onmessage=({data})=>{
            if(data==='stop')this.stopped??=currentFrame;
            else if(data==='pause')this.paused=true;
            else if(data==='resume')this.paused=false;
            else if(validMix(data?.timerMix)){
                const {warm,binaural}=this.gains(currentFrame);
                this.blend={from:{warm,binaural},to:data.timerMix,at:currentFrame};
            }
        };
    }
    private gains(frame:number) {
        const blend=this.blend;
        if(!blend)return this.mix;
        const u=clamp((frame-blend.at)/mixFrames());
        if(u===1){this.mix=blend.to;this.blend=undefined;return this.mix;}
        return {warm:blend.from.warm+(blend.to.warm-blend.from.warm)*u,
            binaural:blend.from.binaural+(blend.to.binaural-blend.from.binaural)*u};
    }
    private initialize(start:number) {
        // Only a late join after graph recreation uses reconstruction. An ordinary pause keeps exact filter histories.
        const warmStart=Math.max(0,start-Math.round(sampleRate*.25));
        const checkpoint=timerCheckpoint(this.program,warmStart);
        this.combined=createRenderer(this.program,'integrated',checkpoint);
        this.tones=createRenderer(this.program,'integrated',checkpoint);
        const left = new Float32Array(128), right = new Float32Array(128);
        for(let frame=warmStart;frame<start;frame+=left.length){
            const frames=Math.min(left.length,start-frame);
            const l=frames===left.length?left:left.subarray(0,frames),r=frames===right.length?right:right.subarray(0,frames);
            this.combined(l,r);this.tones(l,r,true);
        }
        this.pos=start;
        if(start>0)this.rebuiltAt=start;
    }
    private end() {this.port.postMessage({ended:true});return false;}
    process(_inputs:Float32Array[][],outputs:Float32Array[][]) {
        const [left,right]=outputs[0]??[];
        if(!left||!right||left.length!==right.length)return this.end();
        left.fill(0);right.fill(0);
        if(this.stopped!==undefined&&(this.paused||currentFrame>=this.stopped+mixFrames()))return this.end();
        if(this.paused&&this.gate<=0)return true;
        const frame=currentFrame-this.origin;
        const prefix=this.combined?0:Math.min(left.length,Math.max(0,-frame));
        if(prefix===left.length)return true;
        if(!this.combined){
            const start=frame+prefix;
            if(start>=this.program.frames)return this.end();
            this.initialize(start);
        }
        const available=this.paused?Math.min(left.length-prefix,Math.ceil(this.gate*gateFrames())):left.length-prefix;
        const length=Math.min(available,this.program.frames-this.pos);
        if(this.leftTones.length!==left.length){this.leftTones=new Float32Array(left.length);this.rightTones=new Float32Array(left.length);}
        const full=prefix===0&&length===left.length;
        const l=full?left:left.subarray(prefix,prefix+length),r=full?right:right.subarray(prefix,prefix+length);
        const tl=full?this.leftTones:this.leftTones.subarray(0,length),tr=full?this.rightTones:this.rightTones.subarray(0,length);
        this.combined!(l,r);this.tones!(tl,tr,true);
        const a=this.gains(currentFrame+prefix),b=this.gains(currentFrame+prefix+length-1);
        const gateStep=(this.paused?-1:1)/gateFrames();
        for(let i=0;i<length;i++){
            const at=currentFrame+prefix+i,pos=this.pos+i,u=i/Math.max(1,length-1);
            const warm=a.warm+(b.warm-a.warm)*u,binaural=(a.binaural+(b.binaural-a.binaural)*u)*carrierTrim;
            this.gate=clamp(this.gate+gateStep);
            const deClick=this.rebuiltAt===undefined?1:smooth((pos-this.rebuiltAt)/Math.round(sampleRate*.05));
            const fade=smooth(pos/this.entry)*smooth((this.program.frames-pos-1)/this.exit)*deClick*this.gate*
                (this.stopped===undefined?1:smooth(1-(at-this.stopped)/mixFrames()));
            l[i]=((l[i]-tl[i])*warm+tl[i]*binaural)*fade;
            r[i]=((r[i]-tr[i])*warm+tr[i]*binaural)*fade;
        }
        this.pos+=length;
        return this.pos===this.program.frames?this.end():true;
    }
}
registerProcessor(timerProcessor, TimerSoundscape);
