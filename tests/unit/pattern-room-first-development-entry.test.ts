// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { PatternRoomPage } from "../../apps/web/src/pattern-room-page.js";

const { session, request } = vi.hoisted(() => ({ session: vi.fn(), request: vi.fn() }));
vi.mock("../../apps/web/src/auth.js", () => ({ verifySession: session }));
vi.mock("../../apps/web/src/first-development-execution-client.js", () => ({ firstDevelopmentExecutionRequest: request }));
vi.mock("../../apps/web/src/components.js", () => ({ Header: () => null }));

const designer = { businessRoles: ["sample_designer"], capabilities: ["pattern_room:orders:view", "pattern_room:orders:create"] };
const creation = "首轮纯开发／草稿续办";
const continuation = "继续首轮开发草稿";
const launchHref = "/ui/digital-production?workspace=designer&section=create";
let host: HTMLDivElement | undefined;
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  host?.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function menu(user: { businessRoles: string[]; capabilities: string[]; isRoot?: boolean }, mode?: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  session.mockResolvedValue({ status: "authorized", user: { id: "menu-test-actor", ...user } });
  if (mode) request.mockResolvedValue({ mode, formalEnabled: true });
  else request.mockRejectedValue(new Error("pilot-state unavailable"));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(PatternRoomPage)));
  return Object.fromEntries(Array.from(host.querySelectorAll("a"), a => [a.textContent!.trim(), a.getAttribute("href")]));
}

it("links the accepting designer to the original workspace and retains the original Main links", async () => {
  const links = await menu(designer, "accepting");
  expect(links).toEqual({
    "订单打板/杂事看板": "/ui/pattern-room/orders",
    "创建订单": "/ui/pattern-room/create",
    [creation]: launchHref,
  });
  expect(request).toHaveBeenCalledExactlyOnceWith("digital-production/pilot-state", "GET", undefined, undefined, expect.any(AbortSignal));
});

it("offers only the original draft-continuation entry in stopped mode", async () => {
  const links = await menu(designer, "stopped");
  expect(links[continuation]).toBe(launchHref);
  expect(links[creation]).toBeUndefined();
  expect(links["创建订单"]).toBe("/ui/pattern-room/create");
});

it.each(["off", undefined])("retains only old designer links for disabled or unavailable pilot state (%s)", async mode => {
  expect(await menu(designer, mode)).toEqual({
    "订单打板/杂事看板": "/ui/pattern-room/orders",
    "创建订单": "/ui/pattern-room/create",
  });
});

it.each([
  { businessRoles: ["sample_designer"], capabilities: ["pattern_room:orders:view"] },
  { businessRoles: ["pattern_room_supervisor"], capabilities: designer.capabilities },
  { businessRoles: ["order_merchandiser"], capabilities: ["pattern_room:orders:view", "pattern_room:misc:create"] },
])("does not show either pilot entry without both the designer role and its create capability ($businessRoles)", async user => {
  const links = await menu(user, "accepting");
  expect(links[creation]).toBeUndefined();
  expect(links[continuation]).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it("retains production management settings without showing the designer shortcut", async () => {
  const links = await menu({ businessRoles: ["production_management"], capabilities: ["pattern_room:orders:view"] }, "accepting");
  expect(links["首轮开发样板设置"]).toBe("/ui/digital-production?settings=first-development");
  expect(links["正式订单公司时效"]).toBe("/ui/digital-production?settings=first-formal");
  expect(links[creation]).toBeUndefined();
  expect(links[continuation]).toBeUndefined();
});
