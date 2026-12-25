import { TEST_ID_LOWER_THIRD_WIDGET, TEST_ID_LOWER_THIRD_ACTIVE_SECTION, TEST_ID_LOWER_THIRD_LIBRARY_SECTION } from "../../constants/testIds";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { WidgetContainer } from "../WidgetContainer";
import { useLowerThirdState } from "../../hooks/useLowerThirdState";
import { LowerThirdRow } from "./LowerThirdRow";
import { AddLowerThirdDialog } from "./AddLowerThirdDialog";
import { AddLowerThirdMenu } from "./AddLowerThirdMenu";
import type { AddMenuSelection } from "./AddLowerThirdMenu";
import { BulkScriptureDialog } from "./BulkScriptureDialog";
import { EditLowerThirdDialog } from "./EditLowerThirdDialog";
import { PaginationControls } from "./PaginationControls";
import { ExpandedScriptureModal } from "./ExpandedScriptureModal";
import type { ConnectionStatus } from "../../types";
import type { LowerThirdItem, AddLowerThirdInput, EditLowerThirdInput, VerseStepDirection } from "@invisible-av-booth/shared";
import "./LowerThirdWidget.css";

/**
 * Overlay indicator answers one question: will a graphic reach the stream? It deliberately ignores
 * whether template items exist. An earlier "inactive" state keyed off template items in the library,
 * which only appear once session details are filled in, so a working overlay looked inactive
 * (lower-thirds spec Req 5.1).
 */
function deriveOverlayStatus(overlayConnected: boolean, overlayResolutionCorrect: boolean): ConnectionStatus {
  if (!overlayConnected) return { label: "Overlay", status: "unhealthy" };
  if (!overlayResolutionCorrect) return { label: "Overlay", status: "degraded" };
  return { label: "Overlay", status: "healthy" };
}

export function LowerThirdWidget(): ReactNode {
  const { state, sendCommand } = useLowerThirdState();
  const { active, library, phase, autoDismissAt, overlayConnected, overlayResolutionCorrect, transitionLocked, verseStep } = state;
  const extraVerse = verseStep?.outside ?? null;

  const connections = [deriveOverlayStatus(overlayConnected, overlayResolutionCorrect)];

  const templateItems = library.filter((item) => item.source === "template").sort((a, b) => (a.templateName ?? "").localeCompare(b.templateName ?? ""));
  const volunteerItems = library.filter((item) => item.source === "volunteer").sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const handleDismiss = (): void => {
    void sendCommand({ type: "dismiss-active" });
  };

  const handleForceClear = (): void => {
    void sendCommand({ type: "force-clear" });
  };

  const handleActivate = (itemId: string): void => {
    sendCommand({ type: "activate", itemId });
  };

  const handleActivateImmediate = (itemId: string): void => {
    sendCommand({ type: "activate", itemId, skipAnimation: true });
  };

  const handleActivatePage = (itemId: string, startPage: number): void => {
    void sendCommand({ type: "activate", itemId, startPage });
  };

  const handleRemove = (itemId: string): void => {
    void sendCommand({ type: "remove-from-library", itemId });
  };

  const handlePageNext = (): void => {
    void sendCommand({ type: "page-next" });
  };

  const handlePagePrevious = (): void => {
    void sendCommand({ type: "page-previous" });
  };

  const handleStepVerse = (direction: VerseStepDirection): void => {
    void sendCommand({ type: "step-verse", direction });
  };

  const [addType, setAddType] = useState<AddMenuSelection | null>(null);
  const [editItem, setEditItem] = useState<LowerThirdItem | null>(null);
  const [openRowId, setOpenRowId] = useState<string | null>(null);

  // Expanded View is tied to the item it was opened for. It is open only while that item is still the
  // active one, which closes it for every cause at once (dismissed here or on another tablet,
  // auto-dismiss, Force Clear, replaced by another item) without a separate handler per cause. The
  // effect clears the id so re-activating the same item later does not reopen a stale modal (Req 5.27).
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  useEffect(() => {
    if (expandedItemId !== null && active?.id !== expandedItemId) setExpandedItemId(null);
  }, [active?.id, expandedItemId]);

  const handleDismissAndClose = (): void => {
    setExpandedItemId(null);
    void sendCommand({ type: "dismiss-active" });
  };

  const handleExpandedForceClear = (): void => {
    setExpandedItemId(null);
    void sendCommand({ type: "force-clear" });
  };

  const handleAddSave = (input: AddLowerThirdInput): void => {
    sendCommand({ type: "add-to-library", input });
    setAddType(null);
  };

  const handleAddGoLive = (input: AddLowerThirdInput): void => {
    sendCommand({ type: "add-to-library", input }).then((result) => {
      if (result.success && "itemId" in result) {
        sendCommand({ type: "activate", itemId: (result as { itemId: string }).itemId });
      }
    });
    setAddType(null);
  };

  const handleEditSave = (itemId: string, patch: EditLowerThirdInput): void => {
    void sendCommand({ type: "edit-library-item", itemId, patch });
    setEditItem(null);
  };

  return (
    <WidgetContainer title="Lower Thirds" connections={connections}>
      <div className="lower-third-widget" data-testid={TEST_ID_LOWER_THIRD_WIDGET}>
        {/* Active Section */}
        <section className="lt-section" data-testid={TEST_ID_LOWER_THIRD_ACTIVE_SECTION}>
          <span className="lt-section-title">Active</span>
          {active ? (
            <>
              <LowerThirdRow
                item={active}
                section="active"
                isActive={true}
                transitionLocked={transitionLocked}
                phase={phase}
                autoDismissAt={autoDismissAt}
                onDismiss={handleDismiss}
                onForceClear={handleForceClear}
                onExpand={() => setExpandedItemId(active.id)}
                extraVerse={extraVerse}
                onSwipeOpen={() => setOpenRowId(active.id)}
                forceClose={openRowId !== active.id && openRowId !== null}
              />
              {active.pages && active.pages.totalPages > 1 && (
                <PaginationControls
                  item={active}
                  pages={active.pages}
                  transitionLocked={transitionLocked}
                  outsidePlannedRange={extraVerse !== null}
                  onPageNext={handlePageNext}
                  onPagePrevious={handlePagePrevious}
                />
              )}
            </>
          ) : (
            <p className="lt-empty-state">Nothing active</p>
          )}
        </section>

        {/* Library Section */}
        <section className="lt-section lt-section--library" data-testid={TEST_ID_LOWER_THIRD_LIBRARY_SECTION}>
          <span className="lt-section-title">Library</span>
          <div className="lt-library-items">
            {templateItems.length === 0 && volunteerItems.length === 0 ? (
              <p className="lt-empty-state">No items available</p>
            ) : (
              <>
                {templateItems.map((item) => (
                  <LowerThirdRow
                    key={item.id}
                    item={item}
                    section="library"
                    isActive={active?.id === item.id}
                    transitionLocked={transitionLocked}
                    onActivate={handleActivate}
                    onActivateImmediate={handleActivateImmediate}
                    onActivatePage={handleActivatePage}
                    onRemove={handleRemove}
                    onSwipeOpen={() => setOpenRowId(item.id)}
                    forceClose={openRowId !== item.id && openRowId !== null}
                  />
                ))}
                {volunteerItems.map((item) => (
                  <LowerThirdRow
                    key={item.id}
                    item={item}
                    section="library"
                    isActive={active?.id === item.id}
                    transitionLocked={transitionLocked}
                    onActivate={handleActivate}
                    onActivateImmediate={handleActivateImmediate}
                    onActivatePage={handleActivatePage}
                    onRemove={handleRemove}
                    onEdit={setEditItem}
                    onSwipeOpen={() => setOpenRowId(item.id)}
                    forceClose={openRowId !== item.id && openRowId !== null}
                  />
                ))}
              </>
            )}
          </div>
        </section>

        {/* Add Button */}
        <AddLowerThirdMenu onSelect={setAddType} />

        {active && active.type === "Scripture" && expandedItemId === active.id && (
          <ExpandedScriptureModal
            item={active}
            transitionLocked={transitionLocked}
            verseStep={verseStep}
            onClose={() => setExpandedItemId(null)}
            onPageNext={handlePageNext}
            onPagePrevious={handlePagePrevious}
            onStepVerse={handleStepVerse}
            onDismissAndClose={handleDismissAndClose}
            onForceClear={handleExpandedForceClear}
          />
        )}

        {addType === "BulkScripture" && <BulkScriptureDialog sendCommand={sendCommand} onClose={() => setAddType(null)} />}

        {addType && addType !== "BulkScripture" && (
          <AddLowerThirdDialog type={addType} onSave={handleAddSave} onGoLive={handleAddGoLive} onCancel={() => setAddType(null)} />
        )}

        {editItem && <EditLowerThirdDialog item={editItem} onSave={handleEditSave} onCancel={() => setEditItem(null)} />}
      </div>
    </WidgetContainer>
  );
}
