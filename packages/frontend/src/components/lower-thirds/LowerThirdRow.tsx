import {
  TEST_ID_LOWER_THIRD_DISMISS_BUTTON,
  TEST_ID_LOWER_THIRD_EXPAND_BUTTON,
  TEST_ID_LOWER_THIRD_ROW_OUTSIDE_PLAN,
  TEST_ID_LOWER_THIRD_SHOW_BUTTON,
  TEST_ID_LOWER_THIRD_STATUS_OVERLAY,
  TEST_ID_LOWER_THIRD_TEMPLATE_VALUE,
} from "../../constants/testIds";
import type { ReactNode } from "react";
import { IonIcon } from "@ionic/react";
import { chevronExpandOutline } from "ionicons/icons";
import type { LowerThirdItem, AnimationPhase, TitleContent, TitleSubtitleContent, ScriptureContent, ExtraVerse } from "@invisible-av-booth/shared";
import { SwipeableRow } from "../SwipeableRow";
import { ActiveCountdown } from "./ActiveCountdown";
import { ShowPageButton } from "./ShowPageButton";

interface LowerThirdRowProps {
  item: LowerThirdItem;
  section: "active" | "library";
  isActive: boolean;
  transitionLocked: boolean;
  phase?: AnimationPhase;
  autoDismissAt?: string | null;
  onDismiss?: () => void;
  onForceClear?: () => void;
  /** Open the Expanded View for this active scripture item (Req 5.23). */
  onExpand?: () => void;
  /**
   * The Extra Verse on screen, if the volunteer stepped outside the planned verses (Req 5.36). The Active
   * row then shows what is actually on air, not the planned reference, so a volunteer looking only at
   * the widget is never told the wrong scripture is up.
   */
  extraVerse?: ExtraVerse | null;
  onActivate?: (itemId: string) => void;
  onActivateImmediate?: (itemId: string) => void;
  /** Show a multi-page scripture starting on the given 1-based page (Req 5.19-5.22). */
  onActivatePage?: (itemId: string, page: number) => void;
  onRemove?: (itemId: string) => void;
  onEdit?: (item: LowerThirdItem) => void;
  onPageNext?: () => void;
  onPagePrevious?: () => void;
  onSwipeOpen?: () => void;
  forceClose?: boolean;
}

function getDisplayTitle(item: LowerThirdItem): string {
  if (item.source === "template" && item.templateName) return item.templateName;
  const content = item.content;
  if ("title" in content) return (content as TitleContent | TitleSubtitleContent).title;
  return (content as ScriptureContent).formattedReference;
}

/**
 * The resolved value of a template item, shown after the template name so the volunteer can see
 * what will go on air without opening it. Scripture shows its reference, Title shows the title,
 * TitleSubtitle shows the title followed by the subtitle in italics. Rendered as inline runs inside
 * one nowrap box so a single CSS ellipsis cuts the whole value cleanly at the right edge.
 */
function getTemplateValue(item: LowerThirdItem): ReactNode {
  const content = item.content;
  if (item.type === "Scripture") return (content as ScriptureContent).formattedReference;
  if (item.type === "TitleSubtitle") {
    const { title, subtitle } = content as TitleSubtitleContent;
    return (
      <>
        {title} <em className="lt-row-value-subtitle">{subtitle}</em>
      </>
    );
  }
  return (content as TitleContent).title;
}

function getSubtitle(item: LowerThirdItem): string {
  if (item.source === "template") return "Template";
  if (item.type === "Scripture" && item.pages) return `Scripture · ${item.pages.totalPages} page${item.pages.totalPages > 1 ? "s" : ""}`;
  if (item.type === "Scripture" && !item.pages) return "Scripture · Pending";
  return item.type === "TitleSubtitle" ? "Title + Subtitle" : item.type;
}

export function LowerThirdRow({
  item,
  section,
  isActive,
  transitionLocked,
  phase,
  autoDismissAt,
  onDismiss,
  onForceClear,
  onExpand,
  extraVerse,
  onActivate,
  onActivateImmediate,
  onActivatePage,
  onRemove,
  onEdit,
  onSwipeOpen,
  forceClose,
}: LowerThirdRowProps): ReactNode {
  const isDismissing = section === "active" && phase === "dismissing";

  // Build swipe-revealed actions
  const leftActions =
    section === "active" ? (
      <button className="lt-action-btn lt-action-danger" onClick={onForceClear} aria-label="Force Clear">
        <span className="lt-action-icon">⛔</span>
        <span className="lt-action-label">Force Clear</span>
      </button>
    ) : item.source === "volunteer" && !isActive ? (
      <>
        <button className="lt-action-btn" onClick={() => onEdit?.(item)} aria-label="Edit">
          <span className="lt-action-icon">✏️</span>
          <span className="lt-action-label">Edit</span>
        </button>
        <button className="lt-action-btn lt-action-danger" onClick={() => onRemove?.(item.id)} aria-label="Delete">
          <span className="lt-action-icon">🗑</span>
          <span className="lt-action-label">Delete</span>
        </button>
      </>
    ) : section === "library" && !isActive ? (
      <button className="lt-action-btn lt-action-go-live" onClick={() => onActivateImmediate?.(item.id)} disabled={transitionLocked} aria-label="Go Live">
        <span className="lt-action-icon">⚡</span>
        <span className="lt-action-label">Go Live</span>
      </button>
    ) : undefined;

  const leftCount = section === "active" ? 1 : item.source === "volunteer" && !isActive ? 2 : 1;

  // Template rows reveal the same "Go Live" on both sides so a volunteer can never swipe the wrong way. With keyboard
  // reveal (SwipeableRow), that would be two identical Tab stops and two announcements; the second copy is for
  // pointers only.
  const isDuplicateGoLive = item.source === "template" && section === "library" && !isActive;
  const rightActions =
    section === "library" && !isActive ? (
      <button
        className="lt-action-btn lt-action-go-live"
        onClick={() => onActivateImmediate?.(item.id)}
        disabled={transitionLocked}
        aria-label="Go Live"
        {...(isDuplicateGoLive ? { "aria-hidden": true, tabIndex: -1 } : {})}
      >
        <span className="lt-action-icon">⚡</span>
        <span className="lt-action-label">Go Live</span>
      </button>
    ) : undefined;

  const rowContent = (
    <div
      className={`lt-row ${item.used ? "lt-row--used" : ""} ${isActive && section === "library" ? "lt-row--active-badge" : ""}`}
      data-testid={`lower-third-row-${item.id}`}
    >
      {isDismissing && (
        <div className="lt-status-overlay" data-testid={TEST_ID_LOWER_THIRD_STATUS_OVERLAY}>
          Dismissing
        </div>
      )}
      {isActive && section === "library" && <div className="lt-badge">Active</div>}

      <div className="lt-row-content">
        {item.source === "template" ? (
          <span className="lt-row-title lt-row-title--template">
            <span className="lt-row-template-name">{getDisplayTitle(item)}</span>
            <span className="lt-row-template-value" data-testid={TEST_ID_LOWER_THIRD_TEMPLATE_VALUE}>
              {section === "active" && extraVerse ? extraVerse.formattedReference : getTemplateValue(item)}
            </span>
          </span>
        ) : (
          <span className="lt-row-title">{section === "active" && extraVerse ? extraVerse.formattedReference : getDisplayTitle(item)}</span>
        )}
        {section === "active" && extraVerse ? (
          <span className="lt-row-subtitle lt-row-subtitle--outside" data-testid={TEST_ID_LOWER_THIRD_ROW_OUTSIDE_PLAN}>
            Outside planned verses
          </span>
        ) : (
          <span className="lt-row-subtitle">{getSubtitle(item)}</span>
        )}
      </div>

      {/* Auto-dismiss countdown */}
      {section === "active" && autoDismissAt && !isDismissing && <ActiveCountdown autoDismissAt={autoDismissAt} />}

      {/* Primary action button */}
      {/* Expand: active scripture only. Sits left of Dismiss with a double gap so Dismiss is not hit by accident. */}
      {section === "active" && item.type === "Scripture" && onExpand && (
        <button className="lt-action-btn lt-expand-btn" onClick={onExpand} data-testid={TEST_ID_LOWER_THIRD_EXPAND_BUTTON} aria-label="Expand">
          <IonIcon icon={chevronExpandOutline} className="lt-action-icon" aria-hidden="true" />
          <span className="lt-action-label">Expand</span>
        </button>
      )}
      {section === "active" && (
        <button
          className="lt-action-btn lt-action-primary"
          onClick={onDismiss}
          disabled={transitionLocked || isDismissing}
          data-testid={TEST_ID_LOWER_THIRD_DISMISS_BUTTON}
          aria-label="Dismiss"
        >
          <span className="lt-action-icon">✕</span>
          <span className="lt-action-label">Dismiss</span>
        </button>
      )}
      {/* Show page: only for multi-page scripture that is not already on air. Sits left of Show. */}
      {section === "library" && !isActive && item.type === "Scripture" && item.pages && item.pages.totalPages > 1 && onActivatePage && (
        <ShowPageButton item={item} pages={item.pages} transitionLocked={transitionLocked} onShowPage={onActivatePage} />
      )}
      {section === "library" && !isActive && (
        <button
          className="lt-action-btn lt-action-primary"
          onClick={() => onActivate?.(item.id)}
          disabled={transitionLocked}
          data-testid={TEST_ID_LOWER_THIRD_SHOW_BUTTON}
          aria-label="Show"
        >
          <span className="lt-action-icon">▶</span>
          <span className="lt-action-label">Show</span>
        </button>
      )}
    </div>
  );

  return (
    <SwipeableRow leftActions={leftActions} rightActions={rightActions} leftCount={leftCount} rightCount={1} onOpen={onSwipeOpen} forceClose={forceClose}>
      {rowContent}
    </SwipeableRow>
  );
}
