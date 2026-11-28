import type { CommandResult, LowerThirdCommand } from "@invisible-av-booth/shared";
import { toAddInput } from "./bulkScriptureRows";
import type { CompleteRow } from "./bulkScriptureRows";

/**
 * Sequential save for the Bulk Scripture dialog (lower-thirds-bulk-scripture spec, Req 10).
 *
 * Why one command per row and not a bulk command: the existing `add-to-library` already returns a result per
 * item, so the feature stays frontend-only. Why stop at the first failure: continuing would add later rows
 * while leaving the failed one behind, and a retry would then append it after them, breaking the order the
 * volunteer built. Stopping keeps "rows still in the dialog" and "rows not yet in the Library" the same set,
 * in the same order.
 *
 * Why a timeout here and not in `useLowerThirdState.sendCommand`: that hook resolves only when the socket
 * acknowledges, with no limit, and every widget action shares it. A dropped connection mid-save would leave
 * the dialog locked forever. The limit is confined to this feature so no other command's behavior changes.
 *
 * Known gap (accepted, requirement 10.11): Socket.io buffers an emit while disconnected and delivers it on
 * reconnect, so a row reported as timed out may still be added later and a retry can then duplicate it.
 */

export const SAVE_ROW_TIMEOUT_MS = 10_000;

export const SAVE_FALLBACK_MESSAGE = "Could not save";
export const SAVE_TIMEOUT_MESSAGE = "Timed out";

export interface BulkSaveCallbacks {
  /** Called just before a row is sent. `position` is 1-based. */
  onRowStart(row: CompleteRow, position: number, total: number): void;
  onRowSaved(row: CompleteRow): void;
  /** True once the dialog has unmounted; the run stops before sending anything else. */
  isCancelled(): boolean;
}

export type BulkSaveResult = { status: "done" } | { status: "failed"; key: string; message: string } | { status: "cancelled" };

type SendCommand = (command: LowerThirdCommand) => Promise<CommandResult>;

/** Resolves with the command result, or a failure result if it does not arrive in time or the call throws. */
async function sendWithTimeout(send: SendCommand, row: CompleteRow, timeoutMs: number): Promise<CommandResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CommandResult>((resolve) => {
    timer = setTimeout(() => resolve({ success: false, error: SAVE_TIMEOUT_MESSAGE }), timeoutMs);
  });
  try {
    return await Promise.race([send({ type: "add-to-library", input: toAddInput(row) }), timeout]);
  } catch {
    return { success: false, error: SAVE_FALLBACK_MESSAGE };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBulkSave(
  queue: CompleteRow[],
  send: SendCommand,
  callbacks: BulkSaveCallbacks,
  timeoutMs: number = SAVE_ROW_TIMEOUT_MS,
): Promise<BulkSaveResult> {
  for (const [index, row] of queue.entries()) {
    if (callbacks.isCancelled()) return { status: "cancelled" };
    callbacks.onRowStart(row, index + 1, queue.length);
    const result = await sendWithTimeout(send, row, timeoutMs);
    if (!result.success) return { status: "failed", key: row.key, message: result.error || SAVE_FALLBACK_MESSAGE };
    callbacks.onRowSaved(row);
  }
  return { status: "done" };
}
