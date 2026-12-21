import { useState } from "react";
import type { ReactNode } from "react";
import { IonButton, IonSpinner } from "@ionic/react";
import Select from "react-select";
import { darkSelectStyles } from "../../theme/selectStyles";
import { Modal } from "../Modal";
import { ConfirmationModal } from "../ConfirmationModal";
import { usePlatformState } from "../../hooks/usePlatformState";
import { useStore } from "../../store";
import {
  TEST_ID_MANAGE_STREAMS_MODAL,
  TEST_ID_PLATFORM_START_ALL,
  TEST_ID_PLATFORM_STOP_ALL,
  TEST_ID_PLATFORM_ROW,
  TEST_ID_PLATFORM_START_SINGLE,
  TEST_ID_PLATFORM_STOP_SINGLE,
  TEST_ID_PLATFORM_PRIVACY_SELECT,
} from "../../constants/testIds";
import type { PlatformStreamState } from "../../store/platformSlice";

interface ManageStreamsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const PRETTY_NAMES: Record<string, string> = { youtube: "YouTube", facebook: "Facebook" };

function prettyName(key: string): string {
  return PRETTY_NAMES[key] ?? key;
}

const STATUS_LABELS: Record<PlatformStreamState, string> = {
  idle: "Idle",
  starting: "Starting…",
  streaming: "Streaming",
  stopping: "Stopping…",
  error: "Error",
  no_source: "No Source — waiting for OBS…",
  recovering: "Verifying stream…",
};

const STATUS_DOT_CLASS: Record<PlatformStreamState, string> = {
  idle: "widget-dot-inactive",
  starting: "widget-dot-degraded",
  streaming: "widget-dot-healthy",
  stopping: "widget-dot-inactive",
  error: "widget-dot-unhealthy",
  no_source: "widget-dot-unhealthy",
  recovering: "widget-dot-degraded",
};

const SPINNER_STATES: PlatformStreamState[] = ["starting", "stopping", "recovering"];

interface PrivacyOption {
  value: string;
  label: string;
}

const YT_PRIVACY_OPTIONS: PrivacyOption[] = [
  { value: "public", label: "Public" },
  { value: "unlisted", label: "Unlisted" },
  { value: "private", label: "Private" },
];

const FB_PRIVACY_OPTIONS: PrivacyOption[] = [
  { value: "EVERYONE", label: "Public" },
  { value: "ALL_FRIENDS", label: "Friends" },
  { value: "SELF", label: "Only Me" },
];

const privacySelectStyles = darkSelectStyles<PrivacyOption>();

export function ManageStreamsModal({ isOpen, onClose }: ManageStreamsModalProps): ReactNode {
  const { platformStates, platformReadiness, isAnyStarting, isAnyStopping, isAnyStreaming, sendCommand } = usePlatformState();
  const userRole = useStore((s) => s.user?.role);
  const canOverridePrivacy = userRole === "ADMIN" || userRole === "AvPowerUser";
  const platforms = [...platformStates.entries()];
  const empty = platforms.length === 0;
  const [confirmAction, setConfirmAction] = useState<"startAll" | "stopAll" | { type: "start" | "stop"; platformType: string } | null>(null);
  // Privacy the operator picked in the dropdown for the NEXT start only. Cleared once sent, so the
  // following stream starts from the prefill again.
  const [privacyOverrides, setPrivacyOverrides] = useState<Record<string, string>>({});

  // From the backend's readiness data: which platforms need a privacy, and the dropdown prefill
  // (the admin default, or the privacy on air while live).
  const requiredPrivacy = new Set<string>();
  const privacyMap = new Map<string, string>();
  for (const p of platformReadiness) {
    if (p.privacyRequired) requiredPrivacy.add(p.platformType);
    if (p.privacy) privacyMap.set(p.platformType, p.privacy);
  }

  /**
   * The privacy each start must carry. The backend requires an explicit value for YouTube and Facebook
   * profiles and never falls back to the admin default, so the value the volunteer sees in the row is
   * exactly what is sent — including when it is just the untouched prefill.
   */
  function chosenPrivacy(platformType: string): string | undefined {
    if (!requiredPrivacy.has(platformType)) return undefined;
    return privacyOverrides[platformType] ?? privacyMap.get(platformType);
  }

  function privacyForStartAll(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [platformType] of platforms) {
      const privacy = chosenPrivacy(platformType);
      if (privacy !== undefined) result[platformType] = privacy;
    }
    return result;
  }

  const platformLabels = platforms.map(([key]) => prettyName(key)).join(" and ");

  function getStatusLabel(state: PlatformStreamState, error?: string): string {
    if (state === "starting" && error) return error;
    if (state === "error" && error) return error;
    return STATUS_LABELS[state];
  }

  const footer = empty ? (
    <div className="layout-row justify-end">
      <IonButton fill="outline" onClick={onClose}>
        Close
      </IonButton>
    </div>
  ) : (
    <div className="manage-streams-footer">
      <IonButton
        data-testid={TEST_ID_PLATFORM_START_ALL}
        expand="block"
        disabled={isAnyStarting || isAnyStreaming}
        onClick={() => setConfirmAction("startAll")}
      >
        Start All
      </IonButton>
      <IonButton
        data-testid={TEST_ID_PLATFORM_STOP_ALL}
        expand="block"
        color="danger"
        disabled={!isAnyStreaming || isAnyStopping}
        onClick={() => setConfirmAction("stopAll")}
      >
        Stop All
      </IonButton>
    </div>
  );

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} header="Manage Streams" footer={footer}>
        <div data-testid={TEST_ID_MANAGE_STREAMS_MODAL}>
          {empty ? (
            <div className="manage-streams-empty">
              <p className="text-muted">No streaming platforms configured.</p>
              <p className="text-muted text-secondary">Add platforms in Admin Pages → YouTube / Facebook.</p>
            </div>
          ) : (
            <div className="manage-streams-list">
              {platforms.map(([key, platform]) => {
                const name = prettyName(key);
                const canChoosePrivacy = platform.state === "idle" || platform.state === "error";
                // Only show a pending override before a start; once live, show what the backend really used.
                const privacy = (canChoosePrivacy ? privacyOverrides[key] : undefined) ?? privacyMap.get(key);
                const privacyLabel = privacy
                  ? ` (${privacy === "EVERYONE" ? "Public" : privacy === "ALL_FRIENDS" ? "Friends" : privacy === "SELF" ? "Only Me" : privacy.charAt(0).toUpperCase() + privacy.slice(1)})`
                  : "";
                const privacyOptions = key === "youtube" ? YT_PRIVACY_OPTIONS : FB_PRIVACY_OPTIONS;
                const showPrivacyDropdown = canOverridePrivacy && privacy && canChoosePrivacy;
                const showSpinner = SPINNER_STATES.includes(platform.state);
                const actionable = platform.state === "idle" || platform.state === "error" || platform.state === "streaming";

                return (
                  <div key={key} data-testid={TEST_ID_PLATFORM_ROW} className="platform-row">
                    {/* Status indicator */}
                    {showSpinner ? (
                      <IonSpinner name="crescent" className="platform-row-spinner" />
                    ) : (
                      <span className={`${STATUS_DOT_CLASS[platform.state]} platform-row-dot`}>●</span>
                    )}

                    {/* Platform name + privacy */}
                    <div className="platform-row-info">
                      <div className="platform-row-name">
                        {name}
                        {showPrivacyDropdown ? (
                          <div data-testid={TEST_ID_PLATFORM_PRIVACY_SELECT} className="platform-row-privacy-select" onClick={(e) => e.stopPropagation()}>
                            <Select<PrivacyOption>
                              options={privacyOptions}
                              value={privacyOptions.find((o) => o.value === privacy) ?? null}
                              onChange={(opt) => opt && setPrivacyOverrides((prev) => ({ ...prev, [key]: opt.value }))}
                              styles={privacySelectStyles}
                              isSearchable={false}
                              menuPortalTarget={document.body}
                              menuPlacement="auto"
                            />
                          </div>
                        ) : (
                          <span className="text-muted">{privacyLabel}</span>
                        )}
                      </div>
                      <div className="text-muted text-small">{getStatusLabel(platform.state, platform.error)}</div>
                    </div>

                    {/* Action button */}
                    {actionable && (
                      <>
                        {(platform.state === "idle" || platform.state === "error") && (
                          <IonButton
                            data-testid={TEST_ID_PLATFORM_START_SINGLE}
                            className="button-touch-target"
                            onClick={() => setConfirmAction({ type: "start", platformType: key })}
                          >
                            Start Stream
                          </IonButton>
                        )}
                        {platform.state === "streaming" && (
                          <IonButton
                            data-testid={TEST_ID_PLATFORM_STOP_SINGLE}
                            className="button-touch-target"
                            color="danger"
                            onClick={() => setConfirmAction({ type: "stop", platformType: key })}
                          >
                            Stop Stream
                          </IonButton>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

      {/* Start All confirmation */}
      <ConfirmationModal
        isOpen={confirmAction === "startAll"}
        title="Start All Streams"
        body={`Start streaming to ${platformLabels}?`}
        confirmLabel="Go Live"
        cancelLabel="Cancel"
        confirmVariant="primary"
        onConfirm={() => {
          setConfirmAction(null);
          sendCommand({ type: "startAll", privacyByPlatform: privacyForStartAll() });
          setPrivacyOverrides({});
        }}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Stop All confirmation */}
      <ConfirmationModal
        isOpen={confirmAction === "stopAll"}
        title="Stop All Streams"
        body="Stop all streams?"
        confirmLabel="Stop All"
        cancelLabel="Cancel"
        confirmVariant="danger"
        onConfirm={() => {
          setConfirmAction(null);
          sendCommand({ type: "stopAll" });
        }}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Individual start confirmation */}
      <ConfirmationModal
        isOpen={typeof confirmAction === "object" && confirmAction?.type === "start"}
        title="Start Stream"
        body={typeof confirmAction === "object" && confirmAction?.type === "start" ? `Start streaming to ${prettyName(confirmAction.platformType)}?` : ""}
        confirmLabel="Go Live"
        cancelLabel="Cancel"
        confirmVariant="primary"
        onConfirm={() => {
          if (typeof confirmAction === "object" && confirmAction?.type === "start") {
            const { platformType } = confirmAction;
            const privacy = chosenPrivacy(platformType);
            sendCommand({ type: "startPlatform", platformType, ...(privacy !== undefined ? { privacy } : {}) });
            setPrivacyOverrides(({ [platformType]: _used, ...rest }) => rest);
          }
          setConfirmAction(null);
        }}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Individual stop confirmation */}
      <ConfirmationModal
        isOpen={typeof confirmAction === "object" && confirmAction?.type === "stop"}
        title="Stop Stream"
        body={typeof confirmAction === "object" && confirmAction?.type === "stop" ? `Stop streaming to ${prettyName(confirmAction.platformType)}?` : ""}
        confirmLabel="Stop"
        cancelLabel="Cancel"
        confirmVariant="danger"
        onConfirm={() => {
          if (typeof confirmAction === "object" && confirmAction?.type === "stop") {
            sendCommand({ type: "stopPlatform", platformType: confirmAction.platformType });
          }
          setConfirmAction(null);
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </>
  );
}
