import { describe,expect,it } from "vitest";
import { DEVELOPMENT_MEASUREMENTS, DevelopmentDocumentSchema, developmentPublishErrors } from "@dx-rework/contracts/digital-development";
import { buildTodoDeepLink,buildTodoExternalDeepLink } from "../../apps/api/src/todos/deep-link.js";
const document={documentFormatVersion:2,sizeQuantities:[1,0],template:"上衣",quantity:1,sampleSize:"M",orderDate:"2026-09-30",returnDate:null,unit:"cm",sizes:["M","L"],measurements:[{name:"胸围",values:["100","104"]}],interlining:"",placketInterlining:"",sewingThread:"",buttonholeThread:"",stitchDensity:"",washingIroning:"",packaging:"",formalSizes:"",casualSizes:"",mainLabel:false,mainLabelMethod:"",sizeLabel:false,careLabel:false,instructions:"",craft:"无",washing:"内洗",materials:[],files:[{attachmentId:"11111111-1111-4111-8111-111111111111",kind:"款图"}]};
describe("P05 fixed development form contract",()=>{
  it("preserves both source measurement templates and permits washing without film or craft sample",()=>{
    expect(DEVELOPMENT_MEASUREMENTS.上衣).toHaveLength(11);expect(DEVELOPMENT_MEASUREMENTS.裤子).toHaveLength(9);
    expect(DEVELOPMENT_MEASUREMENTS.裤子).toContain("坐围（浪上3 1/4度）");
    for(const template of ["上衣","裤子"])expect(developmentPublishErrors(DevelopmentDocumentSchema.parse({...document,template}))).toEqual([]);
  });
  it("rejects mismatched size columns, duplicate sizes and spoofed ownership",()=>{
    expect(DevelopmentDocumentSchema.safeParse({...document,sizes:["M","M"]}).success).toBe(false);
    expect(DevelopmentDocumentSchema.safeParse({...document,sizes:["M"]}).success).toBe(false);
    expect(DevelopmentDocumentSchema.safeParse({...document,createdBy:"another-person"}).success).toBe(false);
  });
  it('requires explicit assignment of every outside-wash-only positioning board, without requiring a board',()=>{
    const base={...document,washing:'外洗'};
    const board={attachmentId:'22222222-2222-4222-8222-222222222222',kind:'工艺开发板'};
    const need={stepKey:'外洗',part:'',specification:'TEST',instructions:'',attachmentIds:[board.attachmentId]};
    const withBoard={...base,files:[...base.files,board]};
    const plain=DevelopmentDocumentSchema.parse(base),explicit=DevelopmentDocumentSchema.parse({...withBoard,craftRequirements:[need]});
    expect(developmentPublishErrors(plain)).toEqual([]);
    expect(developmentPublishErrors(explicit)).toEqual([]);
    expect(developmentPublishErrors(DevelopmentDocumentSchema.parse(withBoard))).toContain('工艺开发板须明确绑定到本版外洗要求');
    expect(developmentPublishErrors(DevelopmentDocumentSchema.parse({...withBoard,craftRequirements:[need],files:[...withBoard.files,
     {...board,attachmentId:'33333333-3333-4333-8333-333333333333'}]}))).toContain('工艺开发板须明确绑定到本版外洗要求');
    for(const washing of ['内洗','免洗']){
     expect(developmentPublishErrors(DevelopmentDocumentSchema.parse({...base,washing}))).toEqual([]);
     expect(DevelopmentDocumentSchema.safeParse({...explicit,washing}).success).toBe(false);
     expect(developmentPublishErrors(DevelopmentDocumentSchema.parse({...withBoard,washing}))).not.toEqual([]);
    }
    expect(developmentPublishErrors(DevelopmentDocumentSchema.parse({...explicit,craft:'印花'}))).toEqual([]);
  });
  it("opens the actual development sheet under the acceptance prefix and refuses external delivery",()=>{
    const route={routeName:"digital_development" as const,entityId:"11111111-1111-4111-8111-111111111111",todoId:"22222222-2222-4222-8222-222222222222"};
    expect(buildTodoDeepLink("/acceptance/",route)).toContain("/acceptance/ui/digital-production?todo=");
    expect(buildTodoDeepLink("/acceptance/",route)).toContain(`development=${route.entityId}`);
    expect(()=>buildTodoExternalDeepLink("https://example.com/",route)).toThrow("仅限站内");
  });
});
