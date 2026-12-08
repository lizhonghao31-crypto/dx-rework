import {createServer} from "node:http";
import {createHash,randomUUID} from "node:crypto";
import {mkdir,readFile,unlink,writeFile} from "node:fs/promises";
import {join} from "node:path";
import type {ObjectStorage} from "../../../apps/api/src/tools/storage.ts";
import {ObjectStorageObjectNotFoundError} from "../../../apps/api/src/tools/storage.ts";
const sha=(x:Uint8Array)=>createHash("sha256").update(x).digest("hex");
/** Only browser test transport. Receives actual multipart bytes, creates a
 * private non-overwritable object, and leaves readiness to AttachmentService. */
export async function loopbackPaperStorage(directory:string,origin:string){
 await mkdir(directory,{recursive:true,mode:0o700});
 const downloadClaims=new Map<string,{key:string;expiresAt:number;disposition:string}>();
 const mimes=new Map<string,string>();
 const claims=new Map<string,{key:string;expiresAt:number;mimeType:string;sizeBytes:number;sha256:string}>();
 const location=(key:string)=>join(directory,createHash("sha256").update(key).digest("hex"));
 const read=async(key:string)=>readFile(location(key)).catch(error=>{
    if(error?.code==="ENOENT")throw new ObjectStorageObjectNotFoundError();throw error;
 });
 const server=createServer(async(req,res)=>{
   const finish=(status:number)=>{res.writeHead(status,{"Access-Control-Allow-Origin":origin,"Cache-Control":"no-store"});res.end();};
   try{
    if(req.method==="GET"&&req.url?.startsWith("/private-image/")){
      const token=req.url.slice("/private-image/".length),claim=downloadClaims.get(token);
      if(!claim||claim.expiresAt<Date.now()){finish(403);return;}
      const bytes=await read(claim.key);
      res.writeHead(200,{"Content-Type":mimes.get(claim.key)??"application/octet-stream","Content-Length":bytes.length,
        "Content-Disposition":claim.disposition,"Cache-Control":"private,no-store","X-Content-Type-Options":"nosniff"});
      res.end(bytes);return;
    }
    if(req.method!=="POST"||req.url!=="/private-paper-fixture"||req.headers.origin!==origin){finish(403);return;}
    const chunks:Buffer[]=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>1024*1024){finish(413);return;}chunks.push(chunk);}
    const ct=req.headers["content-type"];if(!ct){finish(400);return;}
    const form=await new Response(Buffer.concat(chunks),{headers:{"Content-Type":ct}}).formData();
    const nonce=form.get("isolatedGrant"),key=form.get("key"),file=form.get("file");
    if(typeof nonce!=="string"||typeof key!=="string"||!file||typeof file==="string"){finish(400);return;}
    const claim=claims.get(nonce);
    if(!claim||claim.key!==key||claim.expiresAt<Date.now()||file.type!==claim.mimeType||file.size!==claim.sizeBytes){finish(403);return;}
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(sha(bytes)!==claim.sha256){finish(422);return;}
    await writeFile(location(key),bytes,{flag:"wx",mode:0o600});
    mimes.set(key,file.type);
    finish(204);
   }catch{finish(422);}
 });
 await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
 const address=server.address();
 if(typeof address==="string"||!address)throw Error("No loopback store");
 const store:ObjectStorage={
   async createExactSizeNonOverwritableUploadGrant(key,options){
     const nonce=randomUUID(),expiresAt=Date.now()+Math.min(120,options.ttlSeconds)*1000;
     claims.set(nonce,{...options,key,expiresAt});
     return {method:"POST",uploadUrl:`http://127.0.0.1:${address.port}/private-paper-fixture`,fields:{key,isolatedGrant:nonce},expiresAt:new Date(expiresAt).toISOString()};
   },
   async head(key){const bytes=await read(key);return {sizeBytes:bytes.byteLength,mimeType:mimes.get(key)??"",sha256:sha(bytes)};},
   async readBytes(key,limit){const bytes=await read(key);if(bytes.byteLength>limit)throw Error("object exceeds limit");return bytes;},
   async computeSha256(key){return sha(await read(key));},
   async createDownloadGrant(key,options){
     const nonce=randomUUID(),expiresAt=Date.now()+Math.min(120,options.ttlSeconds)*1000;
     downloadClaims.set(nonce,{key,expiresAt,disposition:options.disposition??"attachment"});
     return {downloadUrl:`http://127.0.0.1:${address.port}/private-image/${nonce}`,expiresAt:new Date(expiresAt).toISOString()};
   },
   async writeImmutable(key,bytes,options){
      if(options.sha256!==sha(bytes))throw Error("wrong checksum");
      await writeFile(location(key),bytes,{flag:"wx",mode:0o600});
   },
   async deleteObject(key){await unlink(location(key));},
 };
 return {store,close:()=>new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()))};
}
