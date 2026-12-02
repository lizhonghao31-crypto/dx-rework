export class DevelopmentPrintOverflow extends Error {}

/** Lay out the exact board in its final single-page print geometry. */
export function paginateDevelopmentPrint(root:HTMLElement){
 const document=root.ownerDocument;
 const board=root.querySelector<HTMLElement>(':scope > [data-print-document="版单"][data-print-single-page="true"]');
 if(!board)throw Error('没有可打印的原版单。');
 const page=document.createElement('section'),flow=document.createElement('div');
 page.className='development-print-page';
 page.dataset.printDocument='版单';
 if(board.dataset.garmentLayout)page.dataset.garmentLayout=board.dataset.garmentLayout;
 flow.className='development-print-page__content';
 const footer=document.createElement('footer'),caption=document.createElement('span'),folio=document.createElement('span');
 footer.className='development-print-page__caption';
 caption.textContent=root.dataset.printPageIdentity??'';
 folio.textContent='版单 · 第 1 / 1 页';
 footer.append(caption,folio);
 flow.append(...board.children);
 page.append(flow,footer);
 root.replaceChildren(page);
 const fits=()=>flow.scrollHeight<=flow.clientHeight+1
  &&(flow.lastElementChild?.getBoundingClientRect().bottom??0)<=flow.getBoundingClientRect().bottom+.25;
 if(fits())return;
 // Measure a counterfactual only on a preview that will be discarded. Never
 // produce a file with a hidden row or use this measurement to shrink images.
 const auxiliaries=Array.from(flow.querySelectorAll<HTMLElement>('[data-print-auxiliary-row]'));
 for(const row of auxiliaries)row.hidden=true;
 const auxiliaryOverflow=auxiliaries.length>0&&fits();
 for(const row of auxiliaries)row.hidden=false;
 const detail=auxiliaryOverflow?'辅料明细放不下一张横向 A4':'版单内容放不下一张横向 A4';
 throw new DevelopmentPrintOverflow(`${detail}，未生成不完整打印。请查看本版本在线资料。`);
}
