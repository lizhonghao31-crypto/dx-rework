import {z} from 'zod';

export const fabricUnits=['米','码','公斤','厘米','英寸','平方米','克','磅','卷','匹'] as const;
export const accessoryUnits=['个','粒','条','张','套','包','米','箱','片','枚','颗','只','根','支','件','块','双','对','组','打','码','厘米','毫米','英寸','平方米','公斤','克','磅','袋','盒','卷','筒','盘','扎','捆','卡'] as const;
export const materialUnits=(kind:MaterialKind):readonly string[]=>kind==='面料'?fabricUnits:accessoryUnits;
export const FabricTypeSchema=z.enum(['针织','梭织']);
export const MaterialKindSchema=z.enum(['面料','辅料']);
export type MaterialKind=z.infer<typeof MaterialKindSchema>;
const label=z.string().trim().max(100);
export const catalogPrice=z.string().regex(/^(0|[1-9]\d{0,9})(\.\d{1,2})?$/,'未税单价最多两位小数');
const positive=z.string().regex(/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/).refine(v=>Number(v)>0,'用量和换算值须大于零');
const fixed:Record<string,[string,bigint]>={
 米:['length',1000000n],码:['length',914400n],厘米:['length',10000n],毫米:['length',1000n],英寸:['length',25400n],
 公斤:['weight',100000000n],克:['weight',100000n],磅:['weight',45359237n],
};
const containers=new Set(['卷','匹','套','包','箱','袋','盒','筒','盘','扎','捆','卡','双','对','组','打']);
export function factorMode(from:string,to:string){
 if(from===to)return 'same';
 if(fixed[from]&&fixed[from]?.[0]===fixed[to]?.[0])return 'fixed';
 return containers.has(from)?'pack':'invalid';
}
export const UnitBasisSchema=z.object({
 purchase:label,stock:label,usage:label,stockPerPurchase:positive.optional(),usagePerStock:positive.optional(),
}).strict().superRefine((u,ctx)=>{
 for(const [from,to,key] of [[u.purchase,u.stock,'stockPerPurchase'],[u.stock,u.usage,'usagePerStock']] as const){
  const mode=factorMode(from,to);
  if(!from||!to||mode==='invalid'||(mode==='pack')!==Boolean(u[key]))ctx.addIssue({code:'custom',path:[key],
   message:mode==='pack'?`请填写每${from}有多少${to}`:`请核对${from}与${to}的换算`});
 }
});
export type UnitBasis=z.infer<typeof UnitBasisSchema>;
function fraction(s:string){
 const [i='',d='']=s.split('.');
 return [BigInt(i+d),10n**BigInt(d.length)] as const;
}
function factor(from:string,to:string,manual?:string){
 if(from===to)return [1n,1n] as const;
 if(manual)return fraction(manual);
 return [fixed[from]![1],fixed[to]![1]] as const;
}
function decimal(n:bigint,d:bigint,places:number){
 const scale=10n**BigInt(places),v=(n*scale+d/2n)/d;
 return (v/scale).toString()+('.'+(v%scale).toString().padStart(places,'0')).replace(/0+$/,'').replace(/\.$/,'');
}
// Shared by the plan and the draft button. Purchase entries accept six
// decimals. Rounding a positive shortfall down would leave an unfillable gap.
export function purchaseQuantity(value:string){
 const [n,d]=fraction(value);
 const scale=1000000n;
 return decimal((n*scale+d-1n)/d,scale,6);
}
export function fixedRatio(from:string,to:string){
 return factorMode(from,to)==='fixed'?decimal(...factor(from,to),12):undefined;
}
// Multiply before rounding. The two steps stay rational even for yards and pounds.
export function materialRequirement(units:UnitBasis,perPiece:string,count:string,price:string){
 const u=UnitBasisSchema.parse(units);
 const [a,b]=factor(u.purchase,u.stock,u.stockPerPurchase),[c,d]=factor(u.stock,u.usage,u.usagePerStock);
 const [q,r]=fraction(perPiece),[m,n]=fraction(count),[p,s]=fraction(price);
 const top=q*m*b*d,bottom=r*n*a*c;
 return {purchase:decimal(top,bottom,12),stock:decimal(q*m*d,r*n*c,12),cost:decimal(top*p,bottom*s,2),costScaled:(top*p*1000000000000n+bottom*s/2n)/(bottom*s)};
}
export const OfferSchema=z.object({supplierId:z.uuid(),version:z.number().int().positive(),name:z.string().min(1).max(200),
 price:catalogPrice,units:UnitBasisSchema}).strict();
export type MaterialOffer=z.infer<typeof OfferSchema>;
export const MaterialProfileSchema=z.object({
 kind:MaterialKindSchema,fabricType:FabricTypeSchema.optional(),expense:z.enum(['车缝辅料','尾部辅料']).optional(),
 thumbnail:z.string().max(24000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
 color:label.optional(),composition:label.optional(),width:label.optional(),weight:label.optional(),weave:label.optional(),
 units:UnitBasisSchema,offers:z.array(OfferSchema).max(50),preferred:z.uuid().optional(),
}).strict().superRefine((v,ctx)=>{
 const error=(message:string)=>ctx.addIssue({code:'custom',message});
 if(v.kind==='辅料'&&v.fabricType)error('辅料不填写面料类型');
 if((v.kind==='辅料')!==Boolean(v.expense))error('请核对辅料费用分类');
 if(new Set(v.offers.map(o=>o.supplierId)).size!==v.offers.length)error('同一供方只能登记一次');
 if(v.preferred&&!v.offers.some(o=>o.supplierId===v.preferred))error('默认供应商不在本行');
 for(const u of [v.units,...v.offers.map(o=>o.units)]){
  if([u.purchase,u.stock,u.usage].some(s=>!materialUnits(v.kind).includes(s)))error('请选择本类物料的有效单位');
  if(u.usage!==v.units.usage)error('同一物料请统一单件用量单位');
 }
});
export type MaterialProfile=z.infer<typeof MaterialProfileSchema>;
export const PackLineSchema=z.object({id:z.uuid(),version:z.number().int().positive(),part:label,usage:positive,usageUnit:label.min(1)}).strict();
export const PackInputSchema=z.object({id:z.uuid(),expectedVersion:z.number().int().nonnegative(),customerCode:label.min(1),
 name:label.min(1),lines:z.array(PackLineSchema).min(1).max(100)}).strict();
export type PackInput=z.infer<typeof PackInputSchema>;
