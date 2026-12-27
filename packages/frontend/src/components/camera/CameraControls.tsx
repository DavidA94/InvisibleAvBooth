import type { CSSProperties, ReactNode, RefObject } from "react";
import { IonToggle, IonIcon, IonButton, IonSpinner } from "@ionic/react";
import { searchOutline } from "ionicons/icons";
import { PtzJoystick } from "./PtzJoystick";
import type { CameraFeature, CameraPreset } from "@invisible-av-booth/shared";
import { secondaryBlockRem } from "../../utils/cameraLayout";
import type { CameraLayoutMode } from "../../utils/cameraLayout";
import { Slider } from "@mui/material";
import {
  TEST_ID_CAMERA_CONTROLS,
  TEST_ID_CAMERA_PREVIEW,
  TEST_ID_CAMERA_OFFLINE_OVERLAY,
  TEST_ID_CAMERA_CONNECTING_OVERLAY,
  TEST_ID_CAMERA_ZOOM_SLIDER,
  TEST_ID_CAMERA_FOCUS_SLIDER,
  TEST_ID_CAMERA_TOGGLE_ROW,
  TEST_ID_CAMERA_GRID_OVERLAY,
  TEST_ID_CAMERA_RESET_PTZ_BUTTON,
  TEST_ID_CAMERA_RESET_PTZ_HINT,
  TEST_ID_CAMERA_SELECTOR_AREA,
  TEST_ID_CAMERA_PRESETS,
  TEST_ID_CAMERA_PAD,
  TEST_ID_CAMERA_SECONDARY,
} from "../../constants/testIds";

export interface CameraControlsProps {
  /** Which arrangement to use (from `computeCameraLayout`). Compact never reaches this component: it is the widget's preview-only view. */
  layout: Exclude<CameraLayoutMode, "compact">;
  /** Largest width of the 16:9 video, in rem, so the video and the rows around it fit the space (from `computeCameraLayout`). */
  videoMaxWidthRem: number;
  /** Ref to the img element for MJPEG preview */
  imgRef: RefObject<HTMLImageElement | null>;
  /** Preview connection status */
  previewStatus: string;
  /** Whether the camera is connected */
  connected: boolean;
  /** Enabled features for this camera */
  features: CameraFeature[];
  /** Whether AI tracking metadata is configured (model !== generic) */
  aiConfigured: boolean;
  /** Whether user has permission for power-user controls (focus, AI) */
  isAdmin: boolean;
  /** Current state values */
  zoom: number;
  zoomMin: number;
  zoomMax: number;
  focus: number;
  focusMin: number;
  focusMax: number;
  autoFocus: boolean;
  aiTracking: boolean;
  aiTilt: boolean;
  aiZoom: boolean;
  /** Presets to display */
  presets: CameraPreset[];
  activePresetId: string | null;
  /** Handlers */
  onZoomChange: (value: number) => void;
  onFocusChange: (value: number) => void;
  onAutoFocusChange: (checked: boolean) => void;
  onAiTrackingChange: (checked: boolean) => void;
  onAiTiltChange: (checked: boolean) => void;
  onAiZoomChange: (checked: boolean) => void;
  onJoystickStart: (pan: number, tilt: number) => void;
  onJoystickMove: (pan: number, tilt: number) => void;
  onJoystickStop: () => void;
  onPresetActivate: (presetId: string) => void;
  /** Double-tap-to-center handler for the video preview */
  onVideoTap?: (e: { clientX: number; clientY: number; currentTarget: Element }) => void;
  /**
   * Re-home the head after it is bumped. Omit when the camera has no VISCA control (button is not rendered).
   * Disabled state is decided by the parent: it must stay disabled while recording/streaming (the reset sweeps the
   * head on air).
   */
  onResetPtz?: () => void;
  resetPtzDisabled?: boolean;
  resetPtzPending?: boolean;
  /** Short explanation shown next to the button when it is disabled because something is live. */
  resetPtzDisabledReason?: string;
  /** Optional camera selector dropdown, at the top of the side column (wide) or of the stack (stacked) */
  cameraSelector?: ReactNode;
}

function hasFeature(features: CameraFeature[], f: CameraFeature): boolean {
  return features.includes(f);
}

/**
 * Which sections of the controls exist for this camera, user and state. The ONE place that decides it: the
 * component renders from it and the widget feeds it to `computeCameraLayout`, so the space the layout reserves
 * always matches what is drawn.
 */
export function describeCameraSections(
  props: Pick<CameraControlsProps, "features" | "aiConfigured" | "aiTracking" | "isAdmin" | "presets"> & { onResetPtz?: (() => void) | undefined },
): {
  hasJoystick: boolean;
  hasZoom: boolean;
  hasPad: boolean;
  hasSecondary: boolean;
  /** Height of the secondary block in rem, for the layout function. */
  secondaryRem: number;
  presetCount: number;
} {
  const hasJoystick = hasFeature(props.features, "pan") || hasFeature(props.features, "tilt");
  const hasZoom = hasFeature(props.features, "zoom");
  const hasFocus = hasFeature(props.features, "focus");
  const hasAiTracking = props.aiConfigured && hasFeature(props.features, "ai-tracking");
  const showFocus = props.isAdmin && hasFocus;
  // Auto Focus, AI Tracking, and (while AI Tracking is on) AI Zooming and AI Tilting.
  const toggleCount = props.isAdmin ? (hasFocus ? 1 : 0) + (hasAiTracking ? 1 : 0) + (hasAiTracking && props.aiTracking ? 2 : 0) : 0;
  const secondaryRem = secondaryBlockRem({ reset: props.onResetPtz !== undefined, focus: showFocus, toggleCount });
  return {
    hasJoystick,
    hasZoom,
    hasPad: hasJoystick || hasZoom,
    hasSecondary: secondaryRem > 0,
    secondaryRem,
    presetCount: props.presets.length,
  };
}

export function CameraControls({
  layout,
  videoMaxWidthRem,
  imgRef,
  previewStatus,
  connected,
  features,
  aiConfigured,
  isAdmin,
  zoom,
  zoomMin,
  zoomMax,
  focus,
  focusMin,
  focusMax,
  autoFocus,
  aiTracking,
  aiTilt,
  aiZoom,
  presets,
  activePresetId,
  onZoomChange,
  onFocusChange,
  onAutoFocusChange,
  onAiTrackingChange,
  onAiTiltChange,
  onAiZoomChange,
  onJoystickStart,
  onJoystickMove,
  onJoystickStop,
  onPresetActivate,
  onVideoTap,
  onResetPtz,
  resetPtzDisabled = false,
  resetPtzPending = false,
  resetPtzDisabledReason,
  cameraSelector,
}: CameraControlsProps): ReactNode {
  const hasPan = hasFeature(features, "pan");
  const hasTilt = hasFeature(features, "tilt");
  const hasFocus = hasFeature(features, "focus");
  const hasAiTracking = aiConfigured && hasFeature(features, "ai-tracking");
  const { hasJoystick, hasZoom, hasPad, hasSecondary } = describeCameraSections({ features, aiConfigured, aiTracking, isAdmin, presets, onResetPtz });
  const showFocusRow = isAdmin && hasFocus;
  const showToggles = isAdmin && (hasFocus || hasAiTracking);

  // The video width is computed at runtime from the measured space (cameraLayout.ts), which CSS cannot derive on its
  // own. Passed as a custom property rather than an inline width so the stylesheet still owns the layout (documented
  // exception to the no-inline-style rule in code-style.md).
  const layoutStyle = { "--camera-video-max-width": `${videoMaxWidthRem}rem` } as CSSProperties;

  return (
    <div className="camera-layout" data-testid={TEST_ID_CAMERA_CONTROLS} data-layout={layout} style={layoutStyle}>
      {cameraSelector && (
        <div className="camera-area-selector" data-testid={TEST_ID_CAMERA_SELECTOR_AREA}>
          {cameraSelector}
        </div>
      )}

      {/* Video: a 16:9 box that fills the width it is given; the framing grid is drawn on the box so it lines up with the picture. */}
      <div className="camera-area-video camera-controls-video">
        <div className="preview-video-container camera-video-frame" data-testid={TEST_ID_CAMERA_PREVIEW}>
          <picture className="camera-grid-overlay" data-testid={TEST_ID_CAMERA_GRID_OVERLAY}>
            <img
              ref={imgRef}
              className="preview-video"
              alt="Camera preview"
              onClick={onVideoTap ? (e) => onVideoTap(e) : undefined}
              style={previewStatus !== "streaming" ? { display: "none" } : undefined}
            />
          </picture>
          {!connected && (
            <div className="preview-overlay" data-testid={TEST_ID_CAMERA_OFFLINE_OVERLAY}>
              <p className="margin-none text-muted">Camera Offline</p>
            </div>
          )}
          {connected && previewStatus !== "streaming" && (
            <div className="preview-overlay" data-testid={TEST_ID_CAMERA_CONNECTING_OVERLAY}>
              <p className="margin-none text-muted">{previewStatus === "connecting" ? "Connecting…" : "No preview"}</p>
            </div>
          )}
        </div>
      </div>

      {/* Presets are the safest control for a volunteer, so they are always on screen and never collapse (Req 8.1). */}
      {presets.length > 0 && (
        <div className="camera-area-presets camera-controls-presets" role="group" aria-label="Presets" data-testid={TEST_ID_CAMERA_PRESETS}>
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`camera-preset-btn ${p.id === activePresetId ? "camera-preset-active" : ""}`}
              onClick={() => onPresetActivate(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      {/* Joystick with the zoom slider beside it, the same height. */}
      {hasPad && (
        <div className="camera-area-pad camera-pad" data-testid={TEST_ID_CAMERA_PAD}>
          {hasJoystick && <PtzJoystick onStart={onJoystickStart} onMove={onJoystickMove} onStop={onJoystickStop} disabled={{ pan: !hasPan, tilt: !hasTilt }} />}
          {hasZoom && (
            <div className="camera-controls-zoom" data-testid={TEST_ID_CAMERA_ZOOM_SLIDER}>
              <IonIcon slot="end" icon={searchOutline} className="camera-zoom-icon" />
              <div className="camera-zoom-track">
                <Slider
                  orientation="vertical"
                  size="medium"
                  valueLabelDisplay="off"
                  min={0}
                  max={1}
                  step={0.01}
                  value={zoomMax > zoomMin ? (zoom - zoomMin) / (zoomMax - zoomMin) : 0}
                  onChange={(_, newValue) => {
                    // Map 0-1 user percentage to the camera's actual zoom range
                    const mapped = zoomMin + (newValue as number) * (zoomMax - zoomMin);
                    onZoomChange(mapped);
                  }}
                />
              </div>
              <span className="camera-zoom-value">{Math.round((zoomMax > zoomMin ? (zoom - zoomMin) / (zoomMax - zoomMin) : 0) * 100)}%</span>
            </div>
          )}
        </div>
      )}

      {/* Everything else: Reset PTZ, focus and the toggles. Own row so it can never overlap the presets. */}
      {hasSecondary && (
        <div className="camera-area-secondary camera-controls-secondary" data-testid={TEST_ID_CAMERA_SECONDARY}>
          {onResetPtz && (
            <div className="camera-reset-ptz-row">
              <IonButton
                data-testid={TEST_ID_CAMERA_RESET_PTZ_BUTTON}
                data-state={resetPtzPending ? "pending" : resetPtzDisabled ? "disabled" : "ready"}
                size="small"
                color="medium"
                disabled={resetPtzDisabled || resetPtzPending}
                onClick={onResetPtz}
              >
                {resetPtzPending ? <IonSpinner name="crescent" /> : "Reset PTZ"}
              </IonButton>
              {/* The re-home takes tens of seconds; say so, or a volunteer will assume it hung and tap again. */}
              {(resetPtzPending || resetPtzDisabledReason) && (
                <span className="camera-reset-ptz-hint" data-testid={TEST_ID_CAMERA_RESET_PTZ_HINT}>
                  {resetPtzPending ? "Camera is re-homing (up to a minute)…" : resetPtzDisabledReason}
                </span>
              )}
            </div>
          )}

          {showFocusRow && (
            <div className="camera-controls-focus" data-testid={TEST_ID_CAMERA_FOCUS_SLIDER}>
              <label className="text-muted text-secondary text-caption">Focus</label>
              <Slider
                size="small"
                valueLabelDisplay="auto"
                min={0}
                max={1}
                step={0.01}
                value={focusMax > focusMin ? (focus - focusMin) / (focusMax - focusMin) : 0}
                valueLabelFormat={(v) => `${Math.round(v * 100)}%`}
                disabled={autoFocus}
                onChange={(_, newValue) => {
                  const mapped = focusMin + (newValue as number) * (focusMax - focusMin);
                  onFocusChange(mapped);
                }}
              />
            </div>
          )}

          {showToggles && (
            <div className="camera-controls-toggles" data-testid={TEST_ID_CAMERA_TOGGLE_ROW}>
              {hasFocus && (
                <label className="camera-toggle-item">
                  <IonToggle checked={autoFocus} onIonChange={(e) => onAutoFocusChange(e.detail.checked)} />
                  Auto Focus
                </label>
              )}
              {hasAiTracking && (
                <label className="camera-toggle-item">
                  <IonToggle checked={aiTracking} onIonChange={(e) => onAiTrackingChange(e.detail.checked)} />
                  AI Tracking
                </label>
              )}
              {hasAiTracking && aiTracking && (
                <label className="camera-toggle-item">
                  <IonToggle checked={aiZoom} onIonChange={(e) => onAiZoomChange(e.detail.checked)} />
                  AI Zooming
                </label>
              )}
              {hasAiTracking && aiTracking && (
                <label className="camera-toggle-item">
                  <IonToggle checked={aiTilt} onIonChange={(e) => onAiTiltChange(e.detail.checked)} />
                  AI Tilting
                </label>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
