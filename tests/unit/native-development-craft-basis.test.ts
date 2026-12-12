import {randomUUID} from "node:crypto";
import {describe,expect,it} from "vitest";
import type {DevelopmentDocument} from "@dx-rework/contracts/first-development-form";
import type {QuotationAssembly,QuotationAssignment} from "@dx-rework/contracts/first-development-quotation";
import {nativeCraftRequirementFingerprint,originalNativeCraftQuoteTarget,plannedNativeDevelopmentCraft} from "../../apps/api/src/production-platform/native-development-craft-basis.js";

type Plan=Pick<DevelopmentDocument,"craft"|"craftSteps"|"craftRequirements"|"files"|"washing"|"washingMethod">;
const fixture:Plan={craft:"无",washing:"免洗",files:[]};
const catalogId=randomUUID(),stepId=randomUUID(),rowId=randomUUID(),authorId=randomUUID();
const rule={minutes:60,calendar:"continuous" as const,reminder:{enabled:false,percent:70}};
const special={craftKind:"special" as const,sequence:2,specialCraft:{id:catalogId,version:5,definition:{name:"原B",enabled:true,
 development:rule,bulk:rule},recordedAt:"2027-01-02T10:00:00.000Z"}};

describe("development craft publication identity",()=>{
 it("keeps the exact original order, separates external washing, and doesn't invent an internal washing task",()=>{
  const document={...fixture,craft:"特殊工艺" as const,craftSteps:[{craftKind:"embroidery" as const,sequence:1},special]};
  expect(plannedNativeDevelopmentCraft({...document,washing:"外洗",washingMethod:"原送洗方法"})?.map(row=>[row.kind,row.position,row.washingMethod]))
   .toEqual([["embroidery",1,null],["special",2,null],["external_wash",3,"原送洗方法"]]);
  expect(plannedNativeDevelopmentCraft({...fixture,washing:"内洗"})).toEqual([]);
  expect(plannedNativeDevelopmentCraft(fixture)).toEqual([]);
 });
 it("changes only the exact step's basis when that step's position drawing or making requirement changes",()=>{
  const file=randomUUID(),other=randomUUID(),key=`special:${catalogId}:5`;
  const document:Plan={...fixture,craft:"特殊工艺",craftSteps:[{craftKind:"embroidery",sequence:1},special],
    files:[{attachmentId:file,kind:"工艺开发板"},{attachmentId:other,kind:"工艺开发板"}],
    craftRequirements:[{stepKey:key,part:"胸",specification:"5cm",instructions:"原做法",attachmentIds:[file]}]};
  const derive=(value:Plan)=>plannedNativeDevelopmentCraft(value)!.map(nativeCraftRequirementFingerprint);
  const changed=derive({...document,craftRequirements:[{...document.craftRequirements![0]!,attachmentIds:[other]}]});
  expect(changed[0]).toBe(derive(document)[0]);
  expect(changed[1]).not.toBe(derive(document)[1]);
  expect(plannedNativeDevelopmentCraft({...document,files:[{attachmentId:file,kind:"款图"}]})).toBeNull();
 });
 it("uses the only exact development quote row including the valid legacy null step ref, never an ambiguous or bulk row",()=>{
  const basis=plannedNativeDevelopmentCraft({...fixture,craft:"特殊工艺",craftSteps:[{...special,sequence:1}]})![0]!;
  const entry={kind:"craft",sourceRef:`craft:special:${catalogId}`,stage:"development",basis:"",
    craftRef:{libraryId:catalogId,libraryVersion:5,stepId:null}} as const;
  const assembly:QuotationAssembly={schemaVersion:1,sourceVersion:3,roundNumber:2,fingerprint:"fixture",rows:{[rowId]:entry}};
  const assigned:QuotationAssignment={rowId,technicalAssigneeId:null,priceAssigneeId:authorId,priceRole:"pattern_room_worker"};
  expect(originalNativeCraftQuoteTarget(basis,stepId,assembly,[assigned])).toEqual({rowId,assignment:assigned});
  expect(originalNativeCraftQuoteTarget(basis,stepId,{...assembly,rows:{[rowId]:entry,[randomUUID()]:entry}},[assigned])).toBeNull();
  expect(originalNativeCraftQuoteTarget(basis,stepId,{...assembly,rows:{[rowId]:{...entry,stage:"bulk"}}},[assigned])).toBeNull();
  expect(originalNativeCraftQuoteTarget(basis,stepId,{...assembly,rows:{[rowId]:{...entry,craftRef:{...entry.craftRef,stepId:randomUUID()}}}},[assigned])).toBeNull();
 });
});
