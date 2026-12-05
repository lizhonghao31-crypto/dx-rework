import {describe,expect,it,vi} from 'vitest';
import {createBoardFeedbackSync,readAfterBoardFeedback} from '../../apps/web/src/development-board-feedback-sync.js';
import {DigitalReadContextChanged,DigitalRequestError} from '../../apps/web/src/digital-production-api.js';

function deferred(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done;});return {promise,resolve};}
describe('same-order board feedback receipt',()=>{
 it('waits for the existing ordinary write, without waiting across sources or rounds',async()=>{
  const sync=createBoardFeedbackSync('source-a'),pending=deferred(),notify=vi.fn(),read=vi.fn(async()=>42);
  const stop=sync.subscribe(notify);
  sync.track('source-b',1,pending.promise);
  await expect(readAfterBoardFeedback(sync,1,()=>true,read)).resolves.toBe(42);
  sync.track('source-a',1,pending.promise);
  await expect(readAfterBoardFeedback(sync,2,()=>true,read)).resolves.toBe(42);
  const current=readAfterBoardFeedback(sync,1,()=>true,read);
  expect(read).toHaveBeenCalledTimes(2);
  pending.resolve();await expect(current).resolves.toBe(42);
  expect(read).toHaveBeenCalledTimes(3);expect(notify).toHaveBeenCalledExactlyOnceWith(1);stop();
 });
 it('retries a discarded read once when the same round starts saving ordinary feedback',async()=>{
  const sync=createBoardFeedbackSync('source-a'),read=vi.fn(async()=>{
   if(read.mock.calls.length===1){sync.track('source-a',1,Promise.resolve());throw new DigitalReadContextChanged();}
   return 'new';
  });
  await expect(readAfterBoardFeedback(sync,1,()=>true,read)).resolves.toBe('new');
  expect(read).toHaveBeenCalledTimes(2);
 });
 it.each([403,409])('does not turn the real HTTP %s into a retry',async status=>{
  const sync=createBoardFeedbackSync('source-a'),original=new DigitalRequestError('原入口拒绝',status,'ORIGINAL','read');
  const read=vi.fn(async()=>{sync.track('source-a',1,Promise.resolve());throw original;});
  await expect(readAfterBoardFeedback(sync,1,()=>true,read)).rejects.toBe(original);
  expect(read).toHaveBeenCalledTimes(1);
 });
 it('ignores late replies on navigation and does not replay a discarded unrelated read',async()=>{
  const sync=createBoardFeedbackSync('source-a'),pending=deferred(),read=vi.fn(async()=>42);
  sync.track('source-a',1,pending.promise);
  let active=true;
  const abandoned=readAfterBoardFeedback(sync,1,()=>active,read);
  active=false;pending.resolve();
  await expect(abandoned).rejects.toMatchObject({name:'AbortError'});expect(read).not.toHaveBeenCalled();
  const discarded=new DigitalReadContextChanged(),unrelated=vi.fn(async()=>{throw discarded;});
  await expect(readAfterBoardFeedback(sync,2,()=>true,unrelated)).rejects.toBe(discarded);
  expect(unrelated).toHaveBeenCalledTimes(1);
 });
});
