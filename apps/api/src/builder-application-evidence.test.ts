import {expect,it} from 'vitest';
import {applicationEvidence} from './builder-application-evidence.ts';
const state='00000000-0000-4000-8000-000000000001',base='a'.repeat(40),actor='owner';
const receipt={state,base,revision:'b'.repeat(40),actor,acceptedAt:'2026-12-04T00:00:00.000Z',files:[{kind:'update',path:'src/api.ts'}]};
it('exports persisted completion and incomplete recovery candidates without claiming Git verification',()=>{
 expect(applicationEvidence(JSON.stringify(receipt),1,state,base,actor)).toMatchObject({status:'completed',verification:'persisted_only',recovery:'not_required'});
 expect(applicationEvidence(JSON.stringify(receipt),0,state,base,actor)).toMatchObject({status:'recorded_incomplete',verification:'persisted_only',recovery:'requires_explicit_validation'});
});
it('fails closed for malformed, wrong-binding, unsafe-path, unknown-field and oversized receipts',()=>{
 for(const value of ['{',JSON.stringify({...receipt,state:'00000000-0000-4000-8000-000000000002'}),JSON.stringify({...receipt,base:'c'.repeat(40)}),JSON.stringify({...receipt,actor:'other'}),JSON.stringify({...receipt,hiddenPrompt:'private'}),JSON.stringify({...receipt,files:[{kind:'update',path:'../private'}]}),'x'.repeat(32769)])expect(()=>applicationEvidence(value,1,state,base,actor)).toThrow('failed validation');
 expect(()=>applicationEvidence(JSON.stringify(receipt),2,state,base,actor)).toThrow('failed validation');
});
