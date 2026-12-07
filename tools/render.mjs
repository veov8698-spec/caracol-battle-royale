import fs from 'fs';import zlib from 'zlib';
const [,, file, out, view, W0='700'] = process.argv;
const lines=fs.readFileSync(file,'utf8').split('\n');
const V=[],F=[];
for(const l of lines){ if(l.startsWith('v ')) V.push(l.split(' ').slice(1).map(Number)); else if(l.startsWith('f ')){const t=l.slice(2).trim().split(/\s+/).map(s=>parseInt(s)-1);for(let i=1;i<t.length-1;i++)F.push([t[0],t[i],t[i+1]]);}}
const W=+W0,H=Math.round(+W0*0.7);
const img=new Uint8Array(W*H*3).fill(40), zb=new Float32Array(W*H).fill(-1e9);
// view: 'x' => look along -x (horizontal=z,vertical=y); 'z' => look along -z (horizontal=x); 'y' top (h=x? v=z)
function proj(v){ if(view==='x') return [v[2],v[1],v[0]]; if(view==='-x') return [-v[2],v[1],-v[0]]; if(view==='z') return [v[0],v[1],v[2]]; if(view==='-z') return [-v[0],v[1],-v[2]]; return [v[0],-v[2],v[1]];}
const P=V.map(proj);
let mnx=1e9,mxx=-1e9,mny=1e9,mxy=-1e9;for(const p of P){mnx=Math.min(mnx,p[0]);mxx=Math.max(mxx,p[0]);mny=Math.min(mny,p[1]);mxy=Math.max(mxy,p[1]);}
const s=Math.min((W-20)/(mxx-mnx),(H-20)/(mxy-mny));
const tx=p=>[10+(p[0]-mnx)*s, H-10-(p[1]-mny)*s, p[2]];
for(const f of F){
  const a=tx(P[f[0]]),b=tx(P[f[1]]),c=tx(P[f[2]]);
  const minX=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))),maxX=Math.min(W-1,Math.ceil(Math.max(a[0],b[0],c[0])));
  const minY=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))),maxY=Math.min(H-1,Math.ceil(Math.max(a[1],b[1],c[1])));
  const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]); if(Math.abs(d)<1e-9)continue;
  for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
    const l1=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d, l2=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d,l3=1-l1-l2;
    if(l1<0||l2<0||l3<0)continue;
    const z=l1*a[2]+l2*b[2]+l3*c[2]; if(z<=zb[y*W+x])continue; zb[y*W+x]=z;
    const col=[0,1,2].map(k=>(l1*V[f[0]][3+k]+l2*V[f[1]][3+k]+l3*V[f[2]][3+k])||0.5);
    for(let k=0;k<3;k++)img[(y*W+x)*3+k]=Math.min(255,col[k]*255*1.6);
  }
}
// png
const raw=Buffer.alloc((W*3+1)*H);for(let y=0;y<H;y++){raw[y*(W*3+1)]=0;Buffer.from(img.buffer,y*W*3,W*3).copy(raw,y*(W*3+1)+1);}
const crcT=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcT[n]=c>>>0;}
const crc=b=>{let c=~0;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return (~c)>>>0;};
const chunk=(t,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(t),d]);const cc=Buffer.alloc(4);cc.writeUInt32BE(crc(td));return Buffer.concat([l,td,cc]);};
const ih=Buffer.alloc(13);ih.writeUInt32BE(W,0);ih.writeUInt32BE(H,4);ih[8]=8;ih[9]=2;
fs.writeFileSync(out,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));
