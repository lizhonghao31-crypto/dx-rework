import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JSDOM} from 'jsdom';
import {expect,it} from 'vitest';
import {ListPagination} from '../../apps/web/src/list-pagination.js';
import {InsetField} from '../../packages/ui/src/index.js';

function pagination(busy=false,totalPages:number|null=12) {
 const html=renderToStaticMarkup(createElement(ListPagination,{
  ariaLabel:'工资分页',page:4,pendingPage:5,totalPages,busy,onPageChange:()=>{},
 }));
 return new JSDOM(html).window.document;
}
it('retains per-page and pending-direction disabled behavior in the shared toolbar',()=>{
 const view=pagination();
 const buttons=Array.from(view.querySelectorAll<HTMLButtonElement>('nav>button'));
 expect(view.querySelector('nav')?.getAttribute('aria-label')).toBe('工资分页');
 expect(buttons.filter(b=>b.disabled).map(b=>b.textContent)).toEqual(['4','5','下一页']);
 expect(buttons.find(b=>b.textContent==='上一页')?.disabled).toBe(false);
 expect(view.querySelector('[aria-current=page]')?.textContent).toBe('4');
 expect(buttons.every(b=>b.type==='button')).toBe(true);
 expect(view.querySelectorAll('.dx-page-jump input[inputmode=numeric]')).toHaveLength(1);
});
it('does not re-enable controls while loading or before the page count is known',()=>{
 for(const view of [pagination(true),pagination(false,null)]){
  expect(view.querySelector('button:enabled,input:enabled')).toBeNull();
 }
});
it('keeps the native suffix, required, disabled, and error semantics in compact fields',()=>{
 const view=new JSDOM(renderToStaticMarkup(createElement(InsetField,{
  label:'件数',required:true,disabled:true,error:'请核对',suffix:'件',id:'qty',type:'number',
 }))).window.document;
 const field=view.querySelector('input')!;
 expect(field.disabled&&field.required).toBe(true);
 expect(field.labels?.[0]?.textContent).toContain('件数');
 expect(field.getAttribute('aria-invalid')).toBe('true');
 expect(view.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('请核对');
 expect(field.closest('.dx-field__control')?.textContent).toContain('件');
});
