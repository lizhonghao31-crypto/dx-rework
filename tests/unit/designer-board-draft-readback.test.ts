import {afterEach,expect,it,vi} from 'vitest';
import {createDesignerBoardDraftReadback} from '../../apps/web/src/designer-board-draft-readback.js';
import {DigitalReadContextChanged,digitalRequest} from '../../apps/web/src/digital-production-api.js';
import {invalidateSession} from '../../apps/web/src/auth-session.js';

function deferred(){let resolve!:(response:Response)=>void;const promise=new Promise<Response>(done=>{resolve=done;});return {promise,resolve};}
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const path='sources/a/production-readiness/sample-handover';
afterEach(()=>vi.unstubAllGlobals());

it('waits for the tracked draft then repeats the original authorized read, not the write',async()=>{
 const old=deferred(),first=deferred(),fetcher=vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(first.promise).mockImplementation(()=>Promise.resolve(json({value:'new'})));
 vi.stubGlobal('fetch',fetcher);
 const scope=createDesignerBoardDraftReadback('a',2),signal=new AbortController().signal;
 const read=scope.read(()=>digitalRequest(path,'GET',undefined,undefined,{signal}),signal);
 const write=scope.write('a',2,{expectedDraftVersion:0},'original-key');
 old.resolve(json({value:'old'}));
 await new Promise(resolve=>setTimeout(resolve,0));
 expect(fetcher).toHaveBeenCalledTimes(2);
 first.resolve(json({draftVersion:1}));
 await expect(write).resolves.toEqual({draftVersion:1});await expect(read).resolves.toEqual({value:'new'});
 expect(fetcher.mock.calls.map(call=>call[1].method)).toEqual(['GET','PUT','GET']);
 expect(fetcher.mock.calls[1]?.[1]).toMatchObject({headers:{'idempotency-key':'original-key'},body:'{"expectedDraftVersion":0}'});
});

it.each(['unrelated','different-round','different-order','different-scope'])('does not attribute a %s write to the page draft',async cause=>{
 const old=deferred(),fetcher=vi.fn().mockReturnValueOnce(old.promise).mockImplementation(()=>Promise.resolve(json({})));
 vi.stubGlobal('fetch',fetcher);
 const scope=createDesignerBoardDraftReadback('a',2),signal=new AbortController().signal;
 const read=scope.read(()=>digitalRequest(path),signal);
 const failure=expect(read).rejects.toBeInstanceOf(DigitalReadContextChanged);
 await scope.write('a',2,{},'tracked');
 if(cause==='unrelated')await digitalRequest('other','POST',{});
 if(cause==='different-round')await scope.write('a',1,{},'other-round');
 if(cause==='different-order')await scope.write('b',2,{},'other-order');
 if(cause==='different-scope')await createDesignerBoardDraftReadback('a',2).write('a',2,{},'other-detail');
 old.resolve(json({}));await failure;
 expect(fetcher).toHaveBeenCalledTimes(3);
});

it.each([401,403,404,500,'offline'] as const)('keeps an actual %s read failure even when a tracked draft changes',async status=>{
 const old=deferred(),fetcher=vi.fn().mockReturnValueOnce(status==='offline'?old.promise.then(()=>{throw Error('OFFLINE');}):old.promise).mockImplementation(()=>Promise.resolve(json({})));
 vi.stubGlobal('fetch',fetcher);
 const scope=createDesignerBoardDraftReadback('a',2),signal=new AbortController().signal;
 const read=scope.read(()=>digitalRequest(path),signal);
 const failure=expect(read).rejects.toMatchObject({operation:'read',status:status==='offline'?null:status});
 await scope.write('a',2,{},'tracked');old.resolve(json({error:{code:'TEST_READ',message:'TEST direct failure'}},status==='offline'?200:status));
 await failure;expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(['navigation','session'])('never installs the previous read after a %s change',async cause=>{
 const old=deferred(),write=deferred();
 const fetcher=vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(write.promise);
 vi.stubGlobal('fetch',fetcher);
 const scope=createDesignerBoardDraftReadback('a',2),controller=new AbortController();
 const result=scope.read(()=>digitalRequest(path,'GET',undefined,undefined,{signal:controller.signal}),controller.signal);
 const cancelled=expect(result).rejects.toMatchObject({name:'AbortError'});
 const writing=scope.write('a',2,{},'original');old.resolve(json({old:true}));
 await new Promise(resolve=>setTimeout(resolve,0));
 if(cause==='navigation'){controller.abort();await cancelled;write.resolve(json({saved:true}));}
 else{invalidateSession();write.resolve(json({saved:true}));await cancelled;}
 await expect(writing).resolves.toEqual({saved:true});expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(['own','other-source','other-round','denied'])('limits a delayed archive read after sample confirmation to its original scope: %s',async mode=>{
 const old=deferred(),fetcher=vi.fn().mockReturnValueOnce(old.promise).mockImplementation(()=>Promise.resolve(json({value:'new'})));
 vi.stubGlobal('fetch',fetcher);
 const scope=createDesignerBoardDraftReadback('a',2),signal=new AbortController().signal;
 const read=scope.read(()=>digitalRequest('sources/a/development/print-sheets?page=1','GET',undefined,undefined,{signal}),signal);
 const expected=mode==='own'?expect(read).resolves.toEqual({value:'new'}):mode==='denied'
  ?expect(read).rejects.toMatchObject({status:403}):expect(read).rejects.toBeInstanceOf(DigitalReadContextChanged);
 await scope.confirmSample(mode==='other-source'?'b':'a',{round:mode==='other-round'?1:2},'one-handover');
 old.resolve(mode==='denied'?json({message:'forbidden'},403):json({value:'old'}));
 await expected;
 expect(fetcher.mock.calls.map(call=>call[1].method)).toEqual(mode==='own'?['GET','POST','GET']:['GET','POST']);
 expect(fetcher.mock.calls[1]?.[1].headers['idempotency-key']).toBe('one-handover');
});
