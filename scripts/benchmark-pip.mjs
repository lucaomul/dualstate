import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {performance} from 'node:perf_hooks';
import {CompanionStore} from '../apps/api/src/companion-store.ts';
import {ProjectTimeline} from '../apps/api/src/project-activity.ts';
import {evaluatePip} from '../apps/api/src/pip-rules.ts';

const directory=await mkdtemp(join(tmpdir(),'dualstate-pip-bench-'));
const store=new CompanionStore(join(directory,'companion.sqlite')),timeline=new ProjectTimeline(join(directory,'timeline.sqlite'));
const samples={evaluate:[],record:[],briefing:[]};
try{
  const project={id:'benchmark',name:'Benchmark',stable:'0'.repeat(40),states:Array.from({length:10},(_,i)=>({
    id:'state-'+i,name:'State '+i,owner:'Member '+i,head:String(i+1).padStart(40,'0'),base:'0'.repeat(40),
    changes:Array.from({length:16},(_,j)=>({path:'src/module-'+(i*5+j)+'.ts',status:'M'}))
  }))};
  for(let i=0;i<100;i++)timeline.add({project:project.id,actor:'Member',action:'file_saved'});
  let count=0;
  for(let i=0;i<105;i++){
    const start=performance.now();
    const findings=evaluatePip({project,observedAt:new Date().toISOString(),reports:new Map(),integrations:[],checks:new Map(),checksRequired:false,tasks:[]});
    const evaluated=performance.now();store.record(project.id,findings);
    const recorded=performance.now();store.briefing(project.id,'member',timeline);
    const end=performance.now();
    if(i>=5){samples.evaluate.push(evaluated-start);samples.record.push(recorded-evaluated);samples.briefing.push(end-recorded);}
    count=findings.length;
  }
  console.log(JSON.stringify({node:process.version,states:10,changedFilesPerState:16,findings:count,activityRecords:100,samples:100,
    milliseconds:Object.fromEntries(Object.entries(samples).map(([k,v])=>{v.sort((a,b)=>a-b);return [k,{p50:+v[49].toFixed(3),p95:+v[94].toFixed(3)}];}))},null,2));
}finally{store.db.close();timeline.close();await rm(directory,{force:true,recursive:true});}
