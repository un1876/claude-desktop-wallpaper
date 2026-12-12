// Drawing programs: for a change none of the template's markers makes, the design chat's Claude writes a small
// program that gives the colour of every point for a share used. It is run by host.ts `runIsolated`, with no
// access to files or the network, once for every few percent; the pictures are kept as the design's frames.
//
// Everything here works on text and bytes.

import type { Pixels } from './convert'
import { fromBase64 } from './photo-sticker'

/** The shares used, in percent, a program is run for. */
export const FRAME_AT: readonly number[] = Array.from({ length: 26 }, (_, i) => i * 4)

/** What a program is told of the reference photo: its pixels, and the size of the image it was looked at in. */
export type Reference = { w: number; h: number; rgba: string; seenW: number; seenH: number }

/**
 * The script that runs a program and prints its pictures: their size, then one line of base64 for each of
 * {@link FRAME_AT}; or a line starting with `ERROR`.
 *
 * @param ref - The photo it may read; without one its points run from 0 to 100 both ways.
 * @param size - How fine the pictures are, 1 for one pixel a pixel of the photo.
 */
export function scriptOf(program: string, ref: Reference | undefined, size: number): string {
  return `const B='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const W=${ref?.seenW ?? 100},H=${ref?.seenH ?? 100},PW=${ref?.w ?? 0},PH=${ref?.h ?? 0};
const PX=(()=>{const s=${JSON.stringify(ref?.rgba ?? '')}.replace(/=+$/,''),o=new Uint8Array(Math.floor(s.length*3/4)),L={};for(let i=0;i<64;i++)L[B[i]]=i;let n=0,b=0,k=0;for(let i=0;i<s.length;i++){b=(b<<6)|L[s[i]];k+=6;if(k>=8){k-=8;o[n++]=(b>>k)&255}}return o})();
const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
const mix=(a,b,k)=>Array.isArray(a)?a.map((v,i)=>v+((b[i]??v)-v)*k):a+(b-a)*k;
const light=c=>(0.2126*c[0]+0.7152*c[1]+0.0722*c[2])/255;
const rand=n=>{const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s)};
const inside=(p,x,y)=>{let r=false;for(let a=0,b=p.length-1;a<p.length;b=a++){const A=p[a],C=p[b];if(A[1]>y!==C[1]>y&&x<(C[0]-A[0])*(y-A[1])/(C[1]-A[1])+A[0])r=!r}return r};
const photo=(x,y)=>{const i=Math.floor(x/W*PW),j=Math.floor(y/H*PH);if(!(i>=0&&j>=0&&i<PW&&j<PH))return[0,0,0,0];const o=(j*PW+i)*4;return[PX[o],PX[o+1],PX[o+2],PX[o+3]]};
try{
const made=(0,eval)(${JSON.stringify(`(function(W,H,photo,inside,mix,clamp,light,rand){\n${program}\n;return{pixel:pixel,area:typeof area==='undefined'?undefined:area}})`)})(W,H,photo,inside,mix,clamp,light,rand);
const a=made.area||[0,0,W,H],k=(PW?PW/W:1)*${size};
let w=Math.max(1,Math.round((a[2]-a[0])*k)),h=Math.max(1,Math.round((a[3]-a[1])*k));const big=Math.max(w,h)/200;if(big>1){w=Math.round(w/big);h=Math.round(h/big)}
print(w+' '+h);let any=false;
for(const at of ${JSON.stringify(FRAME_AT)}){const o=new Uint8Array(w*h*4);
for(let j=0;j<h;j++)for(let i=0;i<w;i++){const c=made.pixel(a[0]+(i+.5)/w*(a[2]-a[0]),a[1]+(j+.5)/h*(a[3]-a[1]),at/100);if(!c)continue;const q=(j*w+i)*4;for(let n=0;n<4;n++){const v=n===3&&c[3]===undefined?255:c[n];if(typeof v!=='number'||v!==v)throw new Error('pixel() gave '+JSON.stringify(c)+' instead of [r, g, b, a]');o[q+n]=clamp(Math.round(v),0,255)}if(o[q+3]>127)any=true}
let s='';for(let i=0;i<o.length;i+=3){const x=o[i],y=o[i+1]||0,z=o[i+2]||0;s+=B[x>>2]+B[(x&3)<<4|y>>4]+B[(y&15)<<2|z>>6]+B[z&63]}print(s)}
if(!any)print('ERROR it draws nothing: every point is clear');
}catch(e){print('ERROR '+e)}
`
}

/** Reads what {@link scriptOf} printed: one picture for each of {@link FRAME_AT}, or why there are none. */
export function readPictures(out: string): Pixels[] | string {
  const lines = out.split('\n').filter(Boolean)
  const wrong = lines.find(l => l.startsWith('ERROR'))
  if (wrong) return wrong.slice(6).slice(0, 300)
  const [w, h] = (lines[0] ?? '').split(' ').map(Number)
  if (!w || !h || lines.length < FRAME_AT.length + 1) return 'it took too long or printed nothing'
  return lines.slice(1, FRAME_AT.length + 1).map(l => ({ width: w, height: h, rgba: fromBase64(l).subarray(0, w * h * 4) }))
}
