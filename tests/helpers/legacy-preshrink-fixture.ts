import {vi} from 'vitest';
import * as route from '../../apps/api/src/production-platform/bulk-preshrink-requirement.js';

// Reproduce the writer that created historical exempt sheets. Never change a frozen fact.
export async function historicalSheet<T>(legacy:boolean,write:()=>Promise<T>){
 if(!legacy)return write();
 const writer=vi.spyOn(route,'newSheetPreshrink').mockReturnValue('无需预缩');
 try{return await write();}finally{writer.mockRestore();}
}
