import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const here=pathToFileURL(resolve('scripts/test-suite-plan.mjs')).href;
const owners=new Set(['scripts/run-business-chain-gate.mjs','scripts/ci/prepare-settings-browser.mjs'].map(p=>pathToFileURL(resolve(p)).href));
const shim=new URL('shard-plan.mjs',import.meta.url).href;
const hooks=registerHooks({resolve(specifier,context,next){
 const res=next(specifier,context);
 if(res.url!==here||!owners.has(context.parentURL))return res;
 return {url:shim,shortCircuit:true};
}});
assert(hooks);
