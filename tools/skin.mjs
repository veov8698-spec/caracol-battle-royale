import fs from 'fs';
const [,,f,skinList,fwd]=process.argv;
const lines=fs.readFileSync(f,'utf8').split('\n');
const V=[];let cur=-1;const part=[];
for(const l of lines){ if(l.startsWith('o ')) cur=+l.match(/part_(\d+)/)[1]; else if(l.startsWith('v ')){V.push(l.split(' ').slice(1).map(Number));} else if(l.startsWith('f ')){for(const t of l.slice(2).trim().split(/\s+/)) part[parseInt(t)-1]=cur;}}
const ids=skinList.split(',').map(Number);
const S=V.map((v,i)=>({v,i})).filter(o=>ids.includes(part[o.i]));
const ax=fwd; // 'z' or 'x'
const h=ax==='z'?2:0, w=ax==='z'?0:2;
// profile along forward axis: bins
const bins={};
for(const o of S){const b=Math.round(o.v[h]*20)/20; (bins[b]??=[]).push(o.v);}
for(const k of Object.keys(bins).map(Number).sort((a,b)=>a-b)){const a=bins[k];const ys=a.map(v=>v[1]);const ws=a.map(v=>v[w]);console.log(k.toFixed(2),'n',a.length,'y',Math.min(...ys).toFixed(2),Math.max(...ys).toFixed(2),'w',Math.min(...ws).toFixed(2),Math.max(...ws).toFixed(2));}
// dark verts (eyes)
const dark=S.filter(o=>o.v[3]+o.v[4]+o.v[5]<0.45);
console.log('dark',dark.length, dark.slice(0,12).map(o=>o.v.slice(0,3).map(x=>x.toFixed(2)).join(',')).join(' | '));
// high verts
const hi=S.filter(o=>o.v[1]>0.33).sort((a,b)=>b.v[1]-a.v[1]).slice(0,12);
console.log(hi.map(o=>o.v.slice(0,3).map(x=>x.toFixed(3)).join(',')).join(' | '));
