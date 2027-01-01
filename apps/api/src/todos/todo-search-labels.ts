import { BUSINESS_TODO_CATEGORY_LABELS } from '@dx-rework/contracts/business-display';
import { workTodoCaption, todoCategoryTitles, todoRouteTaskLabels, todoTaskHeadingOverrides } from '@dx-rework/contracts';

// Search the existing card captions and notification titles for the same categories.
// This dictionary affects matching only; it never grants roles or capabilities.
function searchLabels(kind: 'qc_rework' | 'inhouse_finishing'): Readonly<Record<string, string>> {
  const label = (title: string) => workTodoCaption(title, kind);
  return {
    ...Object.fromEntries(Object.entries(BUSINESS_TODO_CATEGORY_LABELS).map(([category, caption]) => [
      category, [...new Set([label(caption), label(todoCategoryTitles[category] ?? "")].filter(Boolean))].join(' '),
    ])),
    ...Object.fromEntries(Object.entries(todoRouteTaskLabels).map(([route, title]) => [`route:${route}`, label(title)])),
    ...Object.fromEntries(Object.entries(todoTaskHeadingOverrides).map(([category, title]) => [`heading:${category}`, label(title)])),
    rework: kind === 'inhouse_finishing' ? '本厂做尾 做尾单' : '订单返工',
    sourcing: '外发定价选厂 外发定价&选厂',
    production: '实时生产',
    samples: '样衣管理',
    pattern_room: '订单打板',
    suppliers: '供应商中心',
    digital_production: '开发与大货 数字生产',
  };
}

export const todoSearchLabels = searchLabels('qc_rework');
export const finishingSearchLabels = searchLabels('inhouse_finishing');
