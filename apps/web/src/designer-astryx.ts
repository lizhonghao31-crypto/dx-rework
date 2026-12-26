import astryxCss from '@astryxdesign/core/astryx.css?raw';

// A dialog may be portalled out of its workspace. Scope the official sheet to
// both roots once per document, independent of their mount / unmount order.
const scope='.dx-designer-astryx';
const sheet='dx-astryx-core-0-7-16';
if(typeof document!=='undefined'&&!document.getElementById(sheet)){
 const style=document.createElement('style');
 style.id=sheet;
 style.textContent='@scope ('+scope+') {\n'+astryxCss.replaceAll(':root',':scope')+'\n}';
 document.head.append(style);
}

// Keep local theme inheritance for forms and independent dialog roots.
export const designerAstryxCss=`@scope (${scope}) {
 :scope {
  --dx-v2-color-primary:var(--color-accent);
  --dx-form-control-border:var(--color-border-emphasized);
  --dx-form-control-radius:var(--radius-element);
 }
 :scope>.pattern-actions {display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-block:12px}
 :scope>.pattern-actions>button {flex-shrink:0;max-width:100%}
 @media(max-width:600px){
  :scope>.pattern-actions>button {flex:1 0 auto;min-height:40px}
  :scope:is(.cr-tools,.pp) button,.stock-tools button {min-height:40px}
  :is(.cr-query,.stock-query) .astryx-text-input {min-height:40px}
  :is(.cr-query,.stock-query) input {font-size:16px}
 }
}`;
