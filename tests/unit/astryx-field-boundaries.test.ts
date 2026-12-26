import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';

const css=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');

it('leaves component focus and height to the same Astryx wrapper on the production surface',()=>{
 const focus=css('packages/ui/src/production.css').split('\n').find(line=>line.startsWith('.dx-production-ui :focus-visible'));
 const mobile=css('apps/web/src/digital-kpi-density.css').split('\n').find(line=>line.includes('development-golden')&&line.includes(':is(input,select,textarea)'));
 for(const selector of [focus,mobile])expect(selector).toMatch(/:not\([^{}]*\.astryx-text-input/);
});
it('keeps one visible keyboard indicator around an InsetField including its suffix',()=>{
 const base=css('packages/ui/src/components.css');
 expect(base).toMatch(/\.dx-field__control:focus-within\s*\{[^}]*outline:\s*3px solid/);
 expect(base).not.toMatch(/\.dx-field input:focus-visible\s*\{[^}]*outline:\s*\d+px solid/);
});
it('does not bleed the embedded catalog past its own scroll boundary',()=>{
 const layout=css('apps/web/src/auxiliary-catalog-dialog.css');
 expect(layout).toMatch(/\.auxiliary-catalog-table-canvas\s*\{[^}]*--container-padding-inline-start:\s*0px/);
 expect(layout).toMatch(/\.auxiliary-catalog-table-canvas\s*\{[^}]*--container-padding-inline-end:\s*0px/);
});
