import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {expect,test} from '@playwright/test';
import {createApi} from '../apps/api/src/server.ts';

test('project policies show inherited rules, block missing exports, retain audit and allow a corrected contract',async({page})=>{
 const root=await mkdtemp(join(tmpdir(),'ds-intent-ui-')),token=randomBytes(32).toString('hex');
 const app=await createApi({root,token,webRoot:resolve('apps/web/dist'),requiredTestIntents:[{kind:'export',file:'api.ts',name:'Session'}]});
 try{
 const origin=await app.listen({host:'127.0.0.1',port:0});
 const call=async(method:string,path:string,data?:object)=>{const res=await page.request.fetch(origin+'/api'+path,{method,headers:{authorization:'Bearer '+token},data});expect(res.ok(),await res.text()).toBe(true);return res.json();};
 const p=await call('POST','/projects',{name:'Contract policy',files:[{path:'api.ts',content:'export interface Session {id:string}'}]}),base='/projects/'+p.id;
 const state=await call('POST',base+'/states',{name:'API version',owner:'Maintainer'});
 await call('PUT',base+'/states/'+state.id+'/file',{path:'api.ts',revision:state.head,content:'export interface Session {id:string}\nexport const version=1;'});
 const candidate=await call('POST',base+'/integrations',{states:[state.id]});
 await page.addInitScript(key=>sessionStorage.setItem('dualstate-token',key),token);
 await page.goto(origin+'/#integration?project='+p.id+'&report='+candidate.id);
 await page.getByText('Project Intent Contracts',{exact:true}).click();
 await expect(page.getByText('workspace policy · version 1',{exact:true})).toBeVisible();
 const rules=page.getByLabel('Project requirements (JSON)');
 await rules.fill(JSON.stringify([{kind:'export',file:'api.ts',name:'Missing'}]));
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'Save project Intent Contracts'}).click();
 const evidence=page.getByRole('region',{name:'Required test evidence'});
 await expect(evidence).toContainText('exports Missing · missing (project)');
 await expect(page.getByRole('button',{name:'Approve and update stable'})).toBeDisabled();
 await expect(page.getByText('Project policy version 1',{exact:true})).toBeVisible();
 await rules.fill(JSON.stringify([{kind:'export',file:'api.ts',name:'version'}]));
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'Save project Intent Contracts'}).click();
 await expect(evidence).toContainText('exports version · passed (project)');
 await expect(evidence).toContainText('exports Session · passed (workspace)');
 await expect(page.getByRole('button',{name:'Approve and update stable'})).toBeEnabled();
 await page.getByText('Project policy history',{exact:true}).click();
 await expect(page.getByText(/Version 2 · Workspace administrator/)).toBeVisible();
 const persisted=await call('GET',base+'/intent-policy');expect(persisted.version).toBe(2);
 expect((await call('GET',base)).stable).toBe(p.stable);
 }finally{await page.close();await app.close();await rm(root,{recursive:true,force:true});}
});
