import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';

async function mountContractWorkspace(app,output) {
  await build({ configFile: false, logLevel: 'error', oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'import.meta.env.BASE_URL': '"/"', 'process.env.NODE_ENV': '"production"' },
    build: { outDir: output, lib: { entry: resolve('tests/fixtures/contract-transfer-delivery.tsx'), name: 'ContractTransfer', formats: ['iife'] } } });
  const files = await readdir(output);
  const js = await readFile(join(output, files.find(name => name.endsWith('.js'))), 'utf8');
  const css = await readFile(join(output, files.find(name => name.endsWith('.css'))), 'utf8');
  app.get('/ui/sourcing/orders/:id', (_request, reply) => reply.type('text/html; charset=utf-8').send(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${js.replace(/<\/script/gi, '<\\/script')}</script></html>`));
}

// Called by the PostgreSQL sourcing suite. Only test login is supplied by the fixture.
export async function checkContractScheduleInBrowser(app, caseId, previous, stored, release) {
  const { chromium } = await import(process.env.PLAYWRIGHT_IMPORT || 'playwright');
  const output = await mkdtemp(join(tmpdir(), 'dx-contract-schedule-'));
  const evidence = process.env.SOURCING_SCHEDULE_EVIDENCE_DIR;
  let browser;
  try {
    await mountContractWorkspace(app,output);
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
    const detail = `${origin}/ui/sourcing/orders/${caseId}?nativeCase=${caseId}`;
    const open = async (role, width) => {
      const session = await browser.newContext({ viewport: { width, height: 900 } });
      await session.addCookies([{ name: 'dx_rework_session', value: role, url: origin }]);
      const page = await session.newPage();
      const problems = [];
      page.on('pageerror', error => problems.push(error.message));
      page.on('response', response => {
        if (response.status() >= 400) problems.push(`${response.status()} ${new URL(response.url()).pathname}`);
      });
      await page.goto(detail);
      try { await page.locator('.sourcing-contract-bar').waitFor({ timeout: 10000 }); }
      catch (error) { throw new Error(`${role}: ${(await page.locator('body').innerText()).slice(0, 1200)}\n${problems.join('\n')}`, { cause: error }); }
      return page;
    };
    const management = await open('management', 1165);
    const phone = await open('management', 390);
    const readOnly = await open('production-readonly', 1165);
    const match = await open('finance', 1165);
    const difference = await open('finance', 1165);
    const financeMatch = page => page.getByRole('button', { name: '确认与合同一致', exact: true });
    const financeDiff = page => page.getByRole('button', { name: '发现不一致', exact: true });
    const scheduleButton = page => page.getByRole('button', { name: '修改交期', exact: true });
    const downloadHref = page => page.getByRole('link', { name: '下载合同', exact: true }).getAttribute('href');
    const keyFacts = page => page.getByLabel('外发定价选厂订单核心信息');
    await financeMatch(match).waitFor();
    await financeDiff(difference).click();
    await difference.getByRole('checkbox', { name: '数量', exact: true }).check();
    await difference.getByLabel('差异说明').fill('TEST 旧合同财务页');
    assert.equal(await scheduleButton(readOnly).count(), 0);
    assert.equal(await scheduleButton(match).count(), 0);
    assert.equal((await readOnly.request.post(`${origin}/api/sourcing/cases/${caseId}/contract/schedule-dates`, {
      data: {}, headers: { 'idempotency-key': 'readonly-native-schedule' },
    })).status(), 403);
    const oldDownload = await downloadHref(management);
    assert.equal((await management.request.get(origin + oldDownload, { maxRedirects: 0 })).status(), 302);
    if (evidence) await mkdir(evidence, { recursive: true });
    for (const [page, width] of [[management, 1165], [phone, 390]]) {
      await scheduleButton(page).click();
      const dialog = page.getByRole('dialog', { name: '修改交期' });
      assert.equal(await dialog.getByLabel('预计裁片发出').inputValue(), '2026-10-04');
      assert.equal(await dialog.getByLabel('要求交货日期（到工厂）').inputValue(), '2026-10-22');
      assert.equal(await dialog.getByRole('button', { name: '确认改期' }).isDisabled(), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (evidence) await page.screenshot({ path: join(evidence, `schedule-${width}.png`) });
      if (page === phone) await dialog.getByRole('button', { name: '取消' }).click();
    }
    const dialog = management.getByRole('dialog', { name: '修改交期' });
    const sent = [];
    let published;
    await management.route('**/schedule-dates', async route => {
      const request = route.request();
      sent.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] });
      if (sent.length === 1) return route.abort('connectionreset');
      if (sent.length === 2) {
        const committed = await route.fetch();
        published = { status: committed.status(), body: await committed.json() };
        return route.abort('connectionreset');
      }
      return route.continue();
    });
    await dialog.getByLabel('预计裁片发出').fill('2026-10-23');
    await dialog.getByLabel('改期原因').fill('TEST 正常外发入口两项同时改期');
    await dialog.getByRole('button', { name: '确认改期' }).click();
    await dialog.getByRole('alert').waitFor();
    await dialog.getByLabel('要求交货日期（到工厂）').fill('2026-10-25');
    await dialog.getByRole('button', { name: '确认改期' }).click();
    const retryOriginal = management.getByRole('button', { name: '重试原提交', exact: true });
    await management.getByText('改期结果未确认，可以重试原提交，无需重填。').waitFor();
    assert.equal(await scheduleButton(management).count(), 0);
    await retryOriginal.click();
    await stored;
    // A single explicit read exposes cancellation during the in-flight POST.
    await management.getByRole('button', { name: '刷新改期状态', exact: true }).click();
    await management.getByRole('button', { name: '撤销本次改期', exact: true }).waitFor();
    assert.equal(await downloadHref(management), oldDownload);
    await phone.reload();
    await phone.getByText('新版合同生成中，当前合同和日期继续有效。').waitFor();
    await keyFacts(phone).getByText('2026-10-04', { exact: true }).waitFor();
    await keyFacts(phone).getByText('2026-10-22', { exact: true }).waitFor();
    assert.equal(await downloadHref(phone), oldDownload);
    release();
    await management.getByText('改期结果未确认，可以重试原提交，无需重填。').waitFor();
    const post = management.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/schedule-dates'));
    await retryOriginal.click();
    const change = await post;
    assert.equal(change.status(), 200, await change.text());
    const current = (await change.json()).item.sourcingContractDocumentId;
    assert.equal(published.status, 200);
    assert.equal(published.body.item.sourcingContractDocumentId, current);
    assert.equal(sent.length, 3);
    assert.ok(sent[0].key);
    assert.deepEqual(sent, [sent[0], sent[0], sent[0]]);
    assert.equal(sent[0].body.reason, 'TEST 正常外发入口两项同时改期');
    assert.notEqual(current, previous);
    await management.getByText('新版合同与交期已生效。').waitFor();
    await keyFacts(management).getByText('2026-10-23', { exact: true }).waitFor();
    await keyFacts(management).getByText('2026-10-25', { exact: true }).waitFor();
    const newDownload = await downloadHref(management);
    assert.notEqual(newDownload, oldDownload);
    for (const href of [oldDownload, newDownload]) {
      assert.equal((await management.request.get(origin + href, { maxRedirects: 0 })).status(), 302);
    }
    for (const [page, button] of [[match, financeMatch(match)], [difference, difference.getByRole('button', { name: '提交差异核实' })]]) {
      const feedback = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/finance-reconciliations'));
      await button.click();
      const stale = await feedback;
      assert.equal(stale.request().postDataJSON().expectedContractDocumentId, previous);
      assert.equal(stale.status(), 409, await stale.text());
      const feedbackRegion = page === difference ? page.getByRole('dialog', { name: '发现不一致' }) : page;
      await feedbackRegion.getByText('合同已更新，请刷新后重新核对', { exact: true }).waitFor();
    }
    await match.reload();
    const checked = match.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/finance-reconciliations'));
    await financeMatch(match).click();
    const refreshed = await checked;
    assert.equal(refreshed.request().postDataJSON().expectedContractDocumentId, current);
    assert.equal(refreshed.status(), 201, await refreshed.text());
    return current;
  } finally {
    release();
    await browser?.close();
    await rm(output, { recursive: true, force: true });
  }
}

export async function checkContractRetryInBrowser(app,caseId,expectedContractDocumentId,assertStaleUnchanged) {
  const { chromium }=await import(process.env.PLAYWRIGHT_IMPORT||'playwright');
  const output=await mkdtemp(join(tmpdir(),'dx-contract-exact-retry-'));
  let browser;
  try {
    await mountContractWorkspace(app,output);
    const origin=await app.listen({host:'127.0.0.1',port:0});
    await assertStaleUnchanged();
    browser=await chromium.launch({headless:true,
      ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
    const detail=origin+'/ui/sourcing/orders/'+caseId+'?nativeCase='+caseId;
    const open=async(role)=>{
      const context=await browser.newContext();
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await context.addCookies([{name:'dx_rework_session',value:role,url:origin}]);
      const page=await context.newPage();
      await page.goto(detail);
      await page.locator('.sourcing-contract-bar').waitFor();
      return page;
    };
    const management=await open('management');
    assert.equal(await management.getByRole('button',{name:'重试生成',exact:true}).count(),0);
    const merch=await open('merch');
    const post=merch.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/contract/generate'));
    await merch.getByRole('button',{name:'重试生成',exact:true}).click();
    const recovered=await post;
    assert.deepEqual(recovered.request().postDataJSON(),{expectedContractDocumentId});
    assert.equal(recovered.status(),200,await recovered.text());
    assert.equal((await recovered.json()).item.sourcingContractDocumentId,expectedContractDocumentId);
    await merch.getByRole('link',{name:'下载合同',exact:true}).waitFor();
  } finally {
    await browser?.close();
    await rm(output,{recursive:true,force:true});
  }
}
