import {todoDestination} from '../../packages/contracts/src/todo-destination.js';
import {expect,it} from 'vitest';
import {requestedDesignerCraftReview} from '../../apps/web/src/designer-craft-review-location.js';
const source='31f370db-f1c0-4cef-b4de-d99d38defbae',step='20b878c5-9c6d-4a53-ad82-63dc7cee343f';
it('locates the designer on the same order and exact craft step, without treating a query as a grant',()=>{
 const query=new URL(todoDestination({routeName:'digital_development',todoId:step,entityId:source,craftReviewStepId:step}),'https://test.invalid').searchParams;
 expect(query.get('workspace')).toBe('designer');
 expect(requestedDesignerCraftReview(query,source)).toBe(step);
 expect(requestedDesignerCraftReview(query,step)).toBeNull();
 query.append('craftReview','another');
 expect(requestedDesignerCraftReview(query,source)).toBeNull();
});
