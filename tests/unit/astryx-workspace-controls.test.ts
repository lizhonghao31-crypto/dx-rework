import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {JSDOM} from 'jsdom';
import {expect,it} from 'vitest';
import {StockList} from '../../apps/web/src/accessory-stock.js';
import {designerAstryxCss} from '../../apps/web/src/designer-astryx.js';

it('keeps the original searchable warehouse inventory and refresh action in the published field',()=>{
 const view=new JSDOM(renderToStaticMarkup(createElement(StockList))).window.document;
 const input=view.querySelector<HTMLInputElement>('.astryx-text-input input[type=search]');
 expect(input).not.toBeNull();
 expect(input?.labels?.[0]?.textContent).toContain('搜索库存');
 expect(view.querySelector('button')?.textContent).toContain('刷新库存');
 expect(view.querySelector('button')?.type).toBe('button');
});
it('keeps the full published stylesheet out of per-panel and dialog theme fragments',()=>{
 expect(designerAstryxCss).not.toContain('Astryx Pre-compiled');
 expect(designerAstryxCss).toContain('@scope (.dx-designer-astryx)');
 expect(designerAstryxCss).toContain('var(--color-accent)');
});
