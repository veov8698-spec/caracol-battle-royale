import fs from 'fs';
const f=process.argv[2];
const lines=fs.readFileSync(f,'utf8').split('\n');
let parts=[],cur=null;let allv=[];
for(const l of lines){
  if(l.startsWith('o ')){cur={name:l.slice(2).trim(),vs:new Set(),faces:0};parts.push(cur);}
  else if(l.startsWith('v ')){allv.push(l.split(' ').slice(1).map(Number));}
  else if(l.startsWith('f ')){cur.faces++;for(const t of l.slice(2).trim().split(/\s+/)){cur.vs.add(parseInt(t.split('/')[0])-1);}}
}
console.log('verts',allv.length);
for(const p of parts){
  const mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9],c=[0,0,0];
  for(const i of p.vs){const v=allv[i];for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],v[k]);mx[k]=Math.max(mx[k],v[k]);c[k]+=v[3+k]||0;}}
  const n=p.vs.size;
  console.log(p.name.padEnd(16),'v',String(n).padStart(5),'f',String(p.faces).padStart(5),'min',mn.map(x=>x.toFixed(2)).join(','),'max',mx.map(x=>x.toFixed(2)).join(','),'col',c.map(x=>(x/n).toFixed(2)).join(','));
}
