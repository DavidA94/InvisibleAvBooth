import { useCallback } from "react";
import { useStore } from "../store";
import { useSocket } from "../providers/SocketProvider";
import { CTS_PLATFORM_COMMAND } from "@invisible-av-booth/shared";
import type { PlatformConnectionState, PlatformHealthSummary } from "../store/platformSlice";

export interface PlatformCommand {
  type: "startAll" | "stopAll" | "startPlatform" | "stopPlatform";
  platformType?: string;
  /** startPlatform: the privacy chosen for that platform. Required by the backend when the platform has a privacy choice. */
  privacy?: string;
  /** startAll: the privacy chosen for each platform type that has a privacy choice. Required by the backend for those. */
  privacyByPlatform?: Record<string, string>;
}

interface PlatformCommandAck {
  success: boolean;
  error?: string;
}

// Counter, not Date.now(): two refusals in the same millisecond would share an id and one would be lost (see FOLLOWUP.md).
let commandFailureCount = 0;

export type { PlatformConnectionState, PlatformHealthSummary };

export function usePlatformState(): {
  platformStates: Map<string, PlatformConnectionState>;
  relayState: { running: boolean; obsConnected: boolean };
  platformReadiness: PlatformHealthSummary[];
  isAnyStarting: boolean;
  isAnyStopping: boolean;
  isAnyStreaming: boolean;
  sendCommand: (command: PlatformCommand) => void;
} {
  const platformStates = useStore((s) => s.platformStates);
  const relayState = useStore((s) => s.relayState);
  const platformReadiness = useStore((s) => s.platformReadiness);
  const socket = useSocket();

  const isAnyStarting = [...platformStates.values()].some((p) => p.state === "starting");
  const isAnyStopping = [...platformStates.values()].some((p) => p.state === "stopping");
  const isAnyStreaming = [...platformStates.values()].some((p) => p.state === "streaming");

  const sendCommand = useCallback(
    (command: PlatformCommand) => {
      // The backend refuses a start it cannot do safely (e.g. no privacy chosen). Show that refusal:
      // without it the volunteer taps "Go Live" and nothing happens, with no hint why.
      socket?.emit(CTS_PLATFORM_COMMAND, command, (ack?: PlatformCommandAck) => {
        if (!ack || ack.success) return;
        commandFailureCount += 1;
        useStore.getState().addNotification({
          id: `platform-command-failed-${commandFailureCount}`,
          level: "banner",
          severity: "error",
          message: ack.error ?? "The stream command failed",
        });
      });
    },
    [socket],
  );

  return { platformStates, relayState, platformReadiness, isAnyStarting, isAnyStopping, isAnyStreaming, sendCommand };
}
