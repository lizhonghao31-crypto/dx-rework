"""Drive the actual pilot settings UI, not a setup fixture or database writer."""
from playwright.sync_api import expect

def configure_from_empty(page, denied_page, base, settings_key="合成", *, mixed_sewing_calendars=False):
    route="/ui/digital-production?settings=first-development"
    denied_page.goto(base+route,wait_until="domcontentloaded")
    status=denied_page.evaluate("""async () => (await fetch('/api/digital-production/pilot-settings')).status""")
    assert status==403, status
    page.goto(base+route,wait_until="domcontentloaded")
    expect(page.get_by_role("heading",name="首轮开发样板设置")).to_be_visible(timeout=14000)
    before=page.evaluate("""async () => {
      const r=await fetch('/api/digital-production/pilot-settings');
      return {status:r.status,value:await r.json()};
    }""")
    assert before["status"]==200 and before["value"]["version"]==0 and before["value"]["values"] is None, before["status"]
    page.locator('input[name="buffer"]').fill("30")
    for node,minutes in {
        "development_materials":60,"development_pattern":60,"development_cutting":60,
        "development_sewing":60,"development_tail_check":60,"development_sewing_transfer":30,"development_cycle_normal":600,
    }.items():
        page.locator('input[name="'+node+'-minutes"]').fill(str(minutes))
    if mixed_sewing_calendars:
        page.locator('input[name="development_accessories-minutes"]').fill("30")
        page.locator('select[name="development_sewing-calendar"]').select_option("beijing_sunday_excluded")
        page.locator('select[name="development_sewing_transfer-calendar"]').select_option("continuous")
    page.get_by_role("textbox",name=settings_key+"designer 的设计师代码",exact=True).fill("TT")
    page.locator('select[name="cutter"]').select_option(label=settings_key+"cutter")
    page.get_by_role("textbox",name="新品牌编码").fill("PILOT")
    page.get_by_role("textbox",name="新品牌名称").fill("合成品牌")
    page.get_by_role("checkbox",name="男装",exact=True).check()
    page.get_by_role("textbox",name="变更原因").fill("全新隔离数据库通过正式页面设置，未改变接单开关")
    with page.expect_response(lambda r:r.request.method=="POST" and r.url.endswith("/pilot-settings"),timeout=18000) as saved:
        page.get_by_role("button",name="保存样板设置").click()
    assert saved.value.status==200 and saved.value.json()=={"version":1}, saved.value.json()
    expect(page.get_by_role("status").get_by_text("样板设置已保存",exact=False)).to_be_visible()
    print("M2B_EMPTY_DB_SETTINGS_ORIGINAL_BROWSER_PASS",flush=True)
