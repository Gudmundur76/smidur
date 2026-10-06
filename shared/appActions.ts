import type { AppAction, AppPage } from "./appSpec";

/**
 * What a generated-app button should actually do. Every spec action resolves to
 * one of these, so no button in the preview is ever silently inert.
 */
export type ResolvedAppAction =
  | { type: "navigate"; pageId: string }
  | { type: "openCreate"; pageId: string; entityId: string }
  | { type: "viewSuggestion" }
  | { type: "describe"; label: string };

export type ResolveActionContext = {
  /** True when an AI suggestion exists that the preview can show. */
  canViewSuggestion: boolean;
  /** Public share pages cannot write records, so create actions only navigate. */
  readOnly: boolean;
};

const SUGGESTION_LABEL = /tillög/i;

function findEntityPage(pages: readonly AppPage[], entityId: string | undefined) {
  if (!entityId) return undefined;
  return pages.find(page => page.entityId === entityId && (page.layout === "table" || page.layout === "form"))
    ?? pages.find(page => page.entityId === entityId);
}

export function resolveAppAction(
  action: AppAction,
  pages: readonly AppPage[],
  currentPageId: string | undefined,
  context: ResolveActionContext,
): ResolvedAppAction {
  if (SUGGESTION_LABEL.test(action.label) && context.canViewSuggestion) return { type: "viewSuggestion" };

  const targetPage = action.pageId ? pages.find(page => page.id === action.pageId) : undefined;
  if (action.kind === "navigate" && targetPage) return { type: "navigate", pageId: targetPage.id };

  const entityPage = findEntityPage(pages, action.entityId);
  if (entityPage && action.entityId) {
    if ((action.kind === "create" || action.kind === "custom") && !context.readOnly) {
      return { type: "openCreate", pageId: entityPage.id, entityId: action.entityId };
    }
    return { type: "navigate", pageId: entityPage.id };
  }

  if (targetPage && targetPage.id !== currentPageId) return { type: "navigate", pageId: targetPage.id };
  return { type: "describe", label: action.label };
}
