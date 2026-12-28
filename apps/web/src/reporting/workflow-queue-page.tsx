import { formatBusinessDecimal } from "@dx-rework/contracts/business-display";
import type { ManagementReworkQueue, ManagementReworkRow, WorkflowQueueStatus } from "@dx-rework/contracts/reporting";
import { Button, InsetField, StatusBadge, Surface } from "@dx-rework/ui";
import { useEffect, useMemo, useRef, useState } from "react";

import { Header, Shell } from "../components.js";
import { LIST_PAGE_SIZE, ListPagination } from "../list-pagination.js";
import { useDebouncedValue } from "../use-debounced-value.js";
import { loadReworkQueue, reportingPageUrl } from "./reporting-client.js";
import "./reporting.css";

type QueueMeta = Readonly<{
  node: string;
  label: string;
  owner: string;
  action: string;
  next: string;
}>;

const queueMeta: Record<WorkflowQueueStatus, QueueMeta> = {
  pending_process_configuration: {
    node: "N02",
    label: "待配置工序",
    owner: "尾部主管",
    action: "配置返工工序、计划数量、计价单位和单价",
    next: "提交后由 IE 审核。",
  },
  pending_ie_review: {
    node: "N03",
    label: "待 IE 审核",
    owner: "IE",
    action: "审核工序、计划数量、单位和单价",
    next: "IE 通过后自动开始返工。启动失败时，由尾部主管在工序分配页重试。",
  },
  pending_task_assignment: {
    node: "N02",
    label: "执行任务待启动",
    owner: "尾部主管",
    action: "仅处理 IE 通过后未自动启动的预分配任务",
    next: "启动后，工人可以报数。",
  },
  in_progress: {
    node: "N04",
    label: "返工执行报数",
    owner: "返工人员 / 整查 / 已授权代录人",
    action: "按本人执行任务登记实际完成数量",
    next: "全部报完后，由尾部确认最终数量。",
  },
  pending_order_review: {
    node: "N05",
    label: "待最终数量确认",
    owner: "尾部主管",
    action: "核对工人上数与整查数量，填写每道工序最终确认数量",
    next: "确认后交 IE 复核。",
  },
  pending_final_quantity_ie_review: {
    node: "N06",
    label: "最终数量待 IE 复核",
    owner: "IE",
    action: "核对最终确认数量与质量事实，只作通过或退回",
    next: "复核通过后判责，退回则由尾部重新确认数量。",
  },
  pending_quantity_adjustment_ie_review: {
    node: "N05-A",
    label: "数量调整待复核",
    owner: "订单跟单 / IE",
    action: "处理异常数量调整，不影响正常完成登记主流程",
    next: "通过后回到返工执行补齐；拒绝则保留原计划",
  },
};

const actionHref = (order: ManagementReworkRow): string => {
  if (["pending_process_configuration", "pending_ie_review", "pending_task_assignment"].includes(order.status)) {
    return `/ui/process-configuration?rework=${order.reworkOrderId}`;
  }
  return `/ui/work-reporting?rework=${order.reworkOrderId}`;
};

const age = (seconds: number): string => {
  if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))} 分钟`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} 小时`;
  return `${(seconds / 86400).toFixed(1)} 天`;
};

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; requestKey: string; queue: ManagementReworkQueue }
  | { kind: "unavailable"; message: string };

export function WorkflowQueuePage({
  active,
  title,
  statuses,
}: {
  active: string;
  title: string;
  statuses: readonly WorkflowQueueStatus[];
}) {
  const initial = useMemo(() => new URLSearchParams(window.location.search), []);
  const requested = initial.get("queue") as WorkflowQueueStatus | null;
  const [selected, setSelected] = useState<WorkflowQueueStatus>(
    requested && statuses.includes(requested) ? requested : statuses[0]!,
  );
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 180);
  const [overdue, setOverdue] = useState("");
  const [exception, setException] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const baseFilters = useMemo(() => ({
    q: debouncedQ.trim() || undefined,
    overdue: overdue || undefined,
    exception: exception || undefined,
    from: from || undefined,
    to: to || undefined,
    limit: String(LIST_PAGE_SIZE),
  }), [debouncedQ, overdue, exception, from, to]);

  const scopeKey = JSON.stringify([selected, baseFilters]);
  const [paging, setPaging] = useState({ key: "", page: 1 });
  // Remember each filter transition, so clearing a filter cannot resurrect its old page.
  if (paging.key !== scopeKey) setPaging({ key: scopeKey, page: 1 });
  const currentPage = paging.key === scopeKey ? paging.page : 1;
  const requestKey = JSON.stringify([scopeKey, currentPage, refresh]);
  const statusFilter = statuses.join(",");

  const servedFallback = useRef<string | null>(null);
  useEffect(() => {
    const alreadyServed = servedFallback.current === requestKey;
    servedFallback.current = null;
    if (alreadyServed) return;
    const controller = new AbortController();
    setState(current => current.kind === "ready" ? current : { kind: "loading" });
    void loadReworkQueue({
      ...baseFilters, status: selected, statuses: statusFilter, page: String(currentPage),
    }, controller.signal).then(queue => {
      if (controller.signal.aborted) return;
      const nextKey = JSON.stringify([JSON.stringify([queue.selected, baseFilters]), queue.page.page, refresh]);
      setState({ kind: "ready", queue, requestKey: nextKey });
      if (queue.selected !== selected) {
        servedFallback.current = nextKey;
        setSelected(queue.selected);
      }
    }).catch(error => {
      if (!controller.signal.aborted) setState({
        kind: "unavailable", message: error instanceof Error ? error.message : "节点队列读取失败",
      });
    });
    return () => controller.abort();
  }, [baseFilters, currentPage, refresh, requestKey, selected, statusFilter]);

  const selectStatus = (status: WorkflowQueueStatus) => {
    setSelected(status);
    const url = new URL(window.location.href);
    url.searchParams.set("queue", status);
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  };

  const ready = state.kind === "ready" ? state : null;
  const page = ready?.queue.page;
  const busy = ready?.requestKey !== requestKey;
  const items = busy ? [] : page?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((page?.totalCount ?? 0) / LIST_PAGE_SIZE));
  useEffect(() => {
    if (ready && !busy && currentPage > totalPages) setPaging({ key: scopeKey, page: totalPages });
  }, [busy, currentPage, ready, scopeKey, totalPages]);
  const meta = queueMeta[selected];
  const nextStep = selected !== "pending_final_quantity_ie_review" ? meta.next
    : !items.length ? "需判责的返工单复核通过后判责，退回则由尾部重新确认数量。"
    : !items.some(item => item.reworkKind === "inhouse_finishing") ? meta.next
    : items.every(item => item.reworkKind === "inhouse_finishing")
      ? "本厂做尾复核通过后完成，退回则由尾部重新确认数量。"
      : "本厂做尾复核通过后完成，其他返工单通过后判责。退回则由尾部重新确认数量。";
  const canUseUnifiedQuery = page?.canViewReports === true;

  return (
    <Shell active={active}>
      <Header
        title={title}
        subtitle="订单按真实当前状态进入对应节点；处理完成后自动离开本节点并流转到下一节点"
        badge={ready ? `${formatBusinessDecimal(page?.totalCount ?? items.length)} 单当前结果` : "实时节点队列"}
        {...(canUseUnifiedQuery ? { action: "返工统一查询", actionHref: "/ui/tasks" } : {})}
      />

      {state.kind === "unavailable" && <Surface className="reporting-state">{state.message}</Surface>}

      {ready && (
        <>
          <Surface className="workflow-queue-tabs">
            {ready.queue.statuses.map(({status,totalCount}) => (
                <Button
                  key={status}
                  {...(selected === status ? { variant: "primary" as const } : {})}
                  onClick={() => selectStatus(status)}
                >
                  {queueMeta[status].node} · {queueMeta[status].label} · {formatBusinessDecimal(totalCount)} 单
                </Button>
            ))}
          </Surface>

          <Surface className="workflow-queue-guide">
            <div><small>谁来处理</small><strong>{meta.owner}</strong></div>
            <div><small>当前要做什么</small><strong>{meta.action}</strong></div>
            <div><small>完成后去哪里</small><strong>{nextStep}</strong></div>
          </Surface>

          <Surface className="reporting-filters workflow-queue-filters">
            <InsetField
              label="搜索当前节点订单"
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="单号 / 款号 / 订单 / 人员 / 供应商"
            />
            <label>开始日期<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
            <label>结束日期<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
            <label>逾期<select value={overdue} onChange={(event) => setOverdue(event.target.value)}><option value="">全部</option><option value="true">仅逾期</option><option value="false">未逾期</option></select></label>
            <label>异常<select value={exception} onChange={(event) => setException(event.target.value)}><option value="">全部</option><option value="true">仅异常</option><option value="false">无异常</option></select></label>
            <Button onClick={() => setRefresh((value) => value + 1)}>立即刷新</Button>
          </Surface>

          {busy ? <Surface className="reporting-state"><p role="status">正在读取当前节点订单…</p></Surface> : items.length === 0 ? (
            <Surface className="reporting-state">
              当前没有停留在 {meta.node} · {meta.label} 的订单。订单只有进入这个真实节点后才会出现在这里。
            </Surface>
          ) : (
            <div className="reporting-order-grid workflow-order-grid">
              {items.map((order) => (
                <a className="reporting-order-link" href={reportingPageUrl(actionHref(order))} key={order.reworkOrderId}>
                  <Surface className="reporting-order-card workflow-order-card">
                    <div className="reporting-order-card__heading">
                      <div>
                        <strong>{order.reworkNo ?? "返工单"}</strong>
                        <small>{order.styleNo ?? "款号未填写"} · {order.orderNo ?? "订单号未填写"}</small>
                      </div>
                      <StatusBadge tone={order.overdue ? "warning" : order.exceptionCount > 0 ? "danger" : "info"}>{order.node} · {order.nodeLabel}</StatusBadge>
                    </div>
                    <dl>
                      <div><dt>当前节点停留</dt><dd>{age(order.agingSeconds)}</dd></div>
                      <div><dt>返工数量</dt><dd>{order.plannedQuantity === null ? "—" : formatBusinessDecimal(order.plannedQuantity)}</dd></div>
                      <div><dt>最近更新</dt><dd>{new Date(order.updatedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</dd></div>
                      <div><dt>当前异常</dt><dd>{order.exceptionCount ? `${formatBusinessDecimal(order.exceptionCount)} 项` : "无"}</dd></div>
                    </dl>
                    <div className="workflow-order-card__action"><strong>进入当前节点处理 →</strong></div>
                  </Surface>
                </a>
              ))}
            </div>
          )}
          <ListPagination page={currentPage} totalPages={totalPages} onPageChange={page => setPaging({ key: scopeKey, page })} ariaLabel="节点订单分页" busy={busy} />
        </>
      )}

      {state.kind === "loading" && <Surface className="reporting-state">正在读取当前节点订单…</Surface>}
    </Shell>
  );
}

