import { useState, useCallback, useRef, useEffect } from "react";
import type { ReactNode } from "react";
import Select from "react-select";
import { darkSelectStyles } from "../../theme/selectStyles";
import { WidgetContainer } from "../WidgetContainer";
import type { ConnectionStatus } from "../WidgetContainer";
import { CameraControls, describeCameraSections } from "./CameraControls";
import { CameraModalContent } from "./CameraModalContent";
import { useMjpegStream } from "../../hooks/useMjpegStream";
import { usePtzMove } from "../../hooks/usePtzMove";
import { useDoubleTapToCenter } from "../../hooks/useDoubleTapToCenter";
import { useStore } from "../../store";
import { useSocket } from "../../providers/SocketProvider";
import { useElementSize } from "../../hooks/useElementSize";
import { useLiveActivity } from "../../hooks/useLiveActivity";
import { pxToRem } from "../../utils/rem";
import { computeCameraLayout } from "../../utils/cameraLayout";
import { CTS_CAMERA_SET, CTS_CAMERA_PRESET_ACTIVATE, CTS_CAMERA_PTZ_RESET, isLiveActivity } from "@invisible-av-booth/shared";
import type { CameraState, CameraFeature } from "@invisible-av-booth/shared";
import { Modal } from "../Modal";
import {
  TEST_ID_CAMERA_WIDGET,
  TEST_ID_CAMERA_SELECT,
  TEST_ID_CAMERA_PREVIEW,
  TEST_ID_CAMERA_OFFLINE_OVERLAY,
  TEST_ID_CAMERA_CONNECTING_OVERLAY,
} from "../../constants/testIds";

const VISCA_FEATURES: CameraFeature[] = ["pan", "tilt", "zoom", "focus"];

interface CameraWidgetProps {
  enabled?: boolean;
  /** Force selection of a specific camera (used in modal/preset context) */
  forceSelectedId?: string;
}

function hasViscaFeatures(features: CameraFeature[]): boolean {
  return features.some((f) => VISCA_FEATURES.includes(f));
}

function deriveConnections(state: CameraState | null): ConnectionStatus[] {
  const connections: ConnectionStatus[] = [];

  // Camera (NDI preview) — always present
  if (!state) {
    connections.push({ label: "Camera", status: "inactive" });
  } else if (state.connected) {
    connections.push({ label: "Camera", status: "healthy" });
  } else {
    connections.push({ label: "Camera", status: "unhealthy" });
  }

  // Controls (VISCA) — only present if camera has VISCA-using features
  if (state && hasViscaFeatures(state.features)) {
    connections.push({
      label: "Controls",
      status: state.viscaConnected ? "healthy" : "unhealthy",
    });
  }

  return connections;
}

export function CameraWidget({ enabled = true, forceSelectedId }: CameraWidgetProps): ReactNode {
  const cameraStates = useStore((s) => s.cameraStates);
  const user = useStore((s) => s.user);
  const socket = useSocket();
  // The widget's content area. Its width AND height pick the layout (see computeCameraLayout), so the controls
  // appear in the widget whenever they fit and the modal is only needed when they do not.
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodySize = useElementSize(bodyRef);

  const cameras = Object.values(cameraStates);
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (forceSelectedId) return forceSelectedId;
    const saved = typeof window !== "undefined" ? localStorage.getItem("camera-widget-selected") : null;
    return saved ?? "";
  });

  useEffect(() => {
    if (forceSelectedId) {
      setSelectedId(forceSelectedId);
    } else if (!selectedId && cameras.length > 0) {
      setSelectedId(cameras[0]!.cameraId);
    }
  }, [cameras, selectedId, forceSelectedId]);

  useEffect(() => {
    if (selectedId) localStorage.setItem("camera-widget-selected", selectedId);
  }, [selectedId]);

  const currentState = selectedId ? (cameraStates[selectedId] ?? null) : null;
  const { imgRef, status } = useMjpegStream(selectedId ? `/preview/camera/${selectedId}` : "", enabled && !!selectedId);
  const { startMove, updateMove, stopMove } = usePtzMove();

  const isAdmin = user?.role === "ADMIN" || user?.role === "AvPowerUser";
  const features = currentState?.features ?? [];
  const aiConfigured = currentState?.features.includes("ai-tracking") ?? false;

  const [modalOpen, setModalOpen] = useState(false);
  const [resetPending, setResetPending] = useState(false);

  // Reset sweeps the head on air, so it is blocked while anything is live. Uses the shared live rule
  // (session-manager Req 14), the same one the backend guard in app.ts enforces.
  const isLive = isLiveActivity(useLiveActivity());
  const canResetPtz = (currentState?.capabilities.tapToCenter ?? false) && features.some((f) => f === "pan" || f === "tilt");

  const handleResetPtz = useCallback((): void => {
    if (!socket || !selectedId || isLive) return;
    setResetPending(true);
    socket.emit(CTS_CAMERA_PTZ_RESET, { cameraId: selectedId }, (result: { success: boolean; error?: string }) => {
      setResetPending(false);
      useStore.getState().addNotification({
        id: `camera-reset-${Date.now()}`,
        level: "toast",
        severity: result.success ? "info" : "error",
        message: result.success ? "Camera PTZ reset complete" : (result.error ?? "Camera PTZ reset failed"),
      });
    });
  }, [socket, selectedId, isLive]);

  const handleDoubleTap = useDoubleTapToCenter({
    cameraId: selectedId,
    cameraState: currentState,
  });

  const handleJoystickStart = useCallback(
    (pan: number, tilt: number) => {
      if (selectedId) startMove(selectedId, pan, tilt);
    },
    [selectedId, startMove],
  );
  const handleJoystickMove = useCallback(
    (pan: number, tilt: number) => {
      if (selectedId) updateMove(pan, tilt);
    },
    [selectedId, updateMove],
  );
  const handleJoystickStop = useCallback(() => {
    stopMove();
  }, [stopMove]);

  const handleZoomChange = useCallback(
    (zoom: number) => {
      if (socket && selectedId) socket.emit(CTS_CAMERA_SET, { cameraId: selectedId, zoom });
    },
    [socket, selectedId],
  );
  const handleFocusChange = useCallback(
    (focus: number) => {
      if (socket && selectedId) socket.emit(CTS_CAMERA_SET, { cameraId: selectedId, focus });
    },
    [socket, selectedId],
  );
  const handleToggle = useCallback(
    (field: string, value: boolean) => {
      if (socket && selectedId) socket.emit(CTS_CAMERA_SET, { cameraId: selectedId, [field]: value });
    },
    [socket, selectedId],
  );
  const handlePresetActivate = useCallback(
    (presetId: string) => {
      if (socket && selectedId) socket.emit(CTS_CAMERA_PRESET_ACTIVATE, { cameraId: selectedId, presetId });
    },
    [socket, selectedId],
  );

  const connections = deriveConnections(currentState);
  const cameraOptions = cameras.map((c) => ({ value: c.cameraId, label: c.label }));
  const selectedOption = cameraOptions.find((o) => o.value === selectedId) ?? null;

  const controlProps = {
    imgRef,
    previewStatus: status,
    connected: currentState?.connected ?? false,
    features,
    aiConfigured,
    isAdmin,
    zoom: currentState?.position?.zoom ?? 0,
    zoomMin: currentState?.zoomMin ?? 0,
    zoomMax: currentState?.zoomMax ?? 16384,
    focus: currentState?.position?.focus ?? 0,
    focusMin: 0,
    focusMax: 16384,
    autoFocus: currentState?.autoFocus ?? true,
    aiTracking: currentState?.aiTracking ?? false,
    aiTilt: currentState?.aiTilt ?? false,
    aiZoom: currentState?.aiZoom ?? false,
    presets: currentState?.presets ?? [],
    activePresetId: currentState?.activePresetId ?? null,
    onZoomChange: handleZoomChange,
    onFocusChange: handleFocusChange,
    onAutoFocusChange: (v: boolean) => handleToggle("autoFocus", v),
    onAiTrackingChange: (v: boolean) => handleToggle("aiTracking", v),
    onAiTiltChange: (v: boolean) => handleToggle("aiTilt", v),
    onAiZoomChange: (v: boolean) => handleToggle("aiZoom", v),
    onJoystickStart: handleJoystickStart,
    onJoystickMove: handleJoystickMove,
    onJoystickStop: handleJoystickStop,
    onPresetActivate: handlePresetActivate,
    onVideoTap: handleDoubleTap,
    ...(canResetPtz
      ? {
          onResetPtz: handleResetPtz,
          resetPtzDisabled: isLive || !(currentState?.viscaConnected ?? false),
          resetPtzPending: resetPending,
          ...(isLive ? { resetPtzDisabledReason: "Unavailable while recording or streaming" } : {}),
        }
      : {}),
    cameraSelector: (
      <div className="camera-select-wrapper">
        <Select
          data-testid={TEST_ID_CAMERA_SELECT}
          options={cameraOptions}
          value={selectedOption}
          onChange={(opt) => opt && setSelectedId((opt as { value: string }).value)}
          isDisabled={cameras.length <= 1}
          isSearchable={false}
          styles={darkSelectStyles()}
          placeholder="Select Camera"
          menuPortalTarget={document.body}
        />
      </div>
    ),
  };

  // Before the first measurement there is nothing to decide with, so show the plain preview for that instant.
  const sections = describeCameraSections(controlProps);
  const layout =
    bodySize.width > 0
      ? computeCameraLayout({
          widthRem: pxToRem(bodySize.width),
          heightRem: pxToRem(bodySize.height),
          presetCount: sections.presetCount,
          hasJoystick: sections.hasJoystick,
          hasZoom: sections.hasZoom,
          hasReset: sections.hasReset,
          extrasRem: sections.extrasRem,
        })
      : null;
  const isCompact = layout === null || layout.mode === "compact";

  return (
    <div data-testid={TEST_ID_CAMERA_WIDGET} data-state={isCompact ? "compact" : "full"} data-layout={layout?.mode ?? "compact"} className="full-height">
      <WidgetContainer title="Camera" connections={connections}>
        <div ref={bodyRef} className="camera-widget-body">
          {isCompact || layout === null || layout.mode === "compact" ? (
            <div className="preview-video-container" data-testid={TEST_ID_CAMERA_PREVIEW} onClick={() => setModalOpen(true)}>
              <img ref={imgRef} className="preview-video" alt="Camera preview" style={status !== "streaming" ? { display: "none" } : undefined} />
              {currentState && !currentState.connected && (
                <div className="preview-overlay" data-testid={TEST_ID_CAMERA_OFFLINE_OVERLAY}>
                  Camera Offline
                </div>
              )}
              {status !== "streaming" && currentState?.connected && (
                <div className="preview-overlay" data-testid={TEST_ID_CAMERA_CONNECTING_OVERLAY}>
                  Connecting…
                </div>
              )}
            </div>
          ) : (
            <CameraControls
              {...controlProps}
              layout={layout.mode}
              videoMaxWidthRem={layout.videoMaxWidthRem ?? 0}
              joystickSizeRem={layout.joystickRem}
              stackedPad={layout.stackedPad}
            />
          )}
        </div>
      </WidgetContainer>

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} size="large" header="Camera Control">
        <CameraModalContent {...controlProps} />
      </Modal>
    </div>
  );
}
