import fs from 'fs';
const models=[
 {id:'soldier',name:'Soldado',file:'/tmp/repo/caracol/tripo_convert_2ccd1c40-6c7c-4c6e-bff3-39628cfdd045.obj',skin:[0,4],shell:[9],
  remove:(c)=>c[1]>=0.425&&c[2]>-0.15, tf:(v)=>v, headZ0:0.30, shellFilter:null},
 {id:'armored',name:'Blindado',file:'/tmp/repo/war snail 3d model/tripo_convert_dc8b636f-b06c-4681-b330-d359b94732ac.obj',skin:[1],shell:[0],
  remove:(c)=>c[1]>=0.435, tf:(v)=>[-v[2],v[1],v[0]], headZ0:0.30}
];
const b64=(ta)=>Buffer.from(ta.buffer,ta.byteOffset,ta.byteLength).toString('base64');
const out={models:[]};let dbg='';
for(const m of models){
  const lines=fs.readFileSync(m.file,'utf8').split('\n');
  const V=[];const parts=new Map();let cur=null;
  for(const l of lines){
    if(l.startsWith('o ')){cur=+l.match(/part_(\d+)/)[1];parts.set(cur,[]);}
    else if(l.startsWith('v ')){V.push(l.split(' ').slice(1).map(Number));}
    else if(l.startsWith('f ')){const t=l.slice(2).trim().split(/\s+/).map(s=>parseInt(s)-1);for(let i=1;i<t.length-1;i++)parts.get(cur).push([t[0],t[i],t[i+1]]);}
  }
  const groups={skin:[],shell:[],gear:[]};let removed=0;
  for(const [id,tris] of parts){
    const set=new Set();tris.forEach(t=>t.forEach(i=>set.add(i)));
    const c=[0,0,0];for(const i of set)for(let k=0;k<3;k++)c[k]+=V[i][k]/set.size;
    if(m.skin.includes(id))groups.skin.push(...tris);
    else if(m.shell.includes(id))groups.shell.push(...tris);
    else if(m.remove(c)){removed++;}
    else groups.gear.push(...tris);
  }
  console.log(m.id,'removed parts',removed,'tris',Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,v.length])));
  // canonical transform
  const TV=V.map(v=>{const p=m.tf(v);return [p[0],p[1],p[2],v[3],v[4],v[5]];});
  // shell center
  const sv=new Set();groups.shell.forEach(t=>t.forEach(i=>sv.add(i)));
  let mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];for(const i of sv)for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],TV[i][k]);mx[k]=Math.max(mx[k],TV[i][k]);}
  const cen=[(mn[0]+mx[0])/2,(mn[1]+mx[1])/2,(mn[2]+mx[2])/2];
  const dz=cen[2];
  const meta={id:m.id,name:m.name,shellCenter:[0,cen[1],0],shellSize:[mx[0]-mn[0],mx[1]-mn[1],mx[2]-mn[2]],headZ0:m.headZ0-dz,groups:{}};
  // mount height: highest y within r=0.07 of (0,*,-0.02)
  let top=0;const mz=-0.03;
  for(const g of ['shell','gear']){const s=new Set();groups[g].forEach(t=>t.forEach(i=>s.add(i)));for(const i of s){const v=TV[i];if(Math.hypot(v[0],v[2]-dz-mz)<0.08)top=Math.max(top,v[1]);}}
  meta.mount=[0,top,mz];
  for(const g of Object.keys(groups)){
    const idxMap=new Map();const pos=[],col=[],idx=[];
    for(const t of groups[g])for(const i of t){if(!idxMap.has(i)){idxMap.set(i,pos.length/3);const v=TV[i];pos.push(v[0],v[1],v[2]-dz);col.push(Math.round(v[3]*255),Math.round(v[4]*255),Math.round(v[5]*255));}idx.push(idxMap.get(i));}
    meta.groups[g]={n:pos.length/3,p:b64(new Float32Array(pos)),c:b64(new Uint8Array(col)),i:b64(new Uint16Array(idx))};
    // debug obj
    dbg+=`o ${m.id}_${g}\n`;
  }
  console.log(m.id,'center',cen.map(x=>x.toFixed(3)),'top',top.toFixed(3));
  out.models.push(meta);
  // debug obj file
  let o='';let off=0;
  for(const g of Object.keys(groups)){const idxMap=new Map();const vs=[];const fs_=[];for(const t of groups[g])for(const i of t){if(!idxMap.has(i)){idxMap.set(i,vs.length);const v=TV[i];vs.push(`v ${v[0]} ${v[1]} ${v[2]-dz} ${v[3]} ${v[4]} ${v[5]}`);}}
   o+=vs.join('\n')+'\n';for(const t of groups[g])o+=`f ${t.map(i=>idxMap.get(i)+1+off).join(' ')}\n`;off+=vs.length;}
  fs.writeFileSync(`/home/user/sandbox/ref/dbg_${m.id}.obj`,o);
}
fs.writeFileSync('/home/user/sandbox/src/assets/models.json',JSON.stringify(out));
console.log('json size',fs.statSync('/home/user/sandbox/src/assets/models.json').size);
