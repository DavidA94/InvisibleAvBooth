import type { CSSProperties, ReactNode, RefObject } from "react";
import { IonToggle, IonIcon, IonButton, IonSpinner } from "@ionic/react";
import { searchOutline } from "ionicons/icons";
import { PtzJoystick } from "./PtzJoystick";
import type { CameraFeature, CameraPreset } from "@invisible-av-booth/shared";
import { extrasBlockRem } from "../../utils/cameraLayout";
import type { CameraLayoutMode, StackedPad } from "../../utils/cameraLayout";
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
  /** Joystick diameter in rem for the wide layout (the height left under the video, from `computeCameraLayout`). Null or omitted: the standard size. */
  joystickSizeRem?: number | null;
  /** Stacked layout: presets beside the joystick, or the joystick above the presets (from `computeCameraLayout`). Omitted: beside. */
  stackedPad?: StackedPad | null;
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
  hasReset: boolean;
  /** Focus slider and toggles exist (administrators only). */
  hasExtras: boolean;
  /** Height of the focus + toggles block in rem, for the layout function. */
  extrasRem: number;
  presetCount: number;
} {
  const hasJoystick = hasFeature(props.features, "pan") || hasFeature(props.features, "tilt");
  const hasZoom = hasFeature(props.features, "zoom");
  const hasFocus = hasFeature(props.features, "focus");
  const hasAiTracking = props.aiConfigured && hasFeature(props.features, "ai-tracking");
  const showFocus = props.isAdmin && hasFocus;
  // Auto Focus, AI Tracking, and (while AI Tracking is on) AI Zooming and AI Tilting.
  const toggleCount = props.isAdmin ? (hasFocus ? 1 : 0) + (hasAiTracking ? 1 : 0) + (hasAiTracking && props.aiTracking ? 2 : 0) : 0;
  const extrasRem = extrasBlockRem({ focus: showFocus, toggleCount });
  return {
    hasJoystick,
    hasZoom,
    hasReset: props.onResetPtz !== undefined,
    hasExtras: extrasRem > 0,
    extrasRem,
    presetCount: props.presets.length,
  };
}

/**
 * The camera controls, arranged for the space they have (video-control-and-preview Req 4.4, 5.1, 8.1).
 *
 * The SAME parts are built once and placed two ways:
 *  - wide:    row 1 [ video | selector over Reset PTZ (over focus/toggles for admins) ]
 *             row 2 [ presets (2 columns, scroll) | joystick (square, as large as the height left allows) ]
 *             and the zoom slider to the right of both rows, the full height of the widget
 *  - stacked: [ selector | Reset PTZ ] then [ video ; presets (1 column, as tall as what is left) + joystick ] with zoom
 *             spanning the video and joystick rows, then extras. Narrow (3 columns): the joystick sits above the presets.
 * They are two arrangements in code, not one grid bent two ways: the zoom slider spans different things in each (the
 * whole widget vs. the video and joystick rows), and the presets live in different places (under the joystick vs.
 * beside it), which one grid cannot express without cross-row spanning that stretches neighbouring rows.
 *
 * Presets scroll inside their own box instead of taking height from the joystick or the video: the joystick and video
 * are sized first, and the presets get what is left (Req 8.1).
 */
export function CameraControls({
  layout,
  videoMaxWidthRem,
  joystickSizeRem = null,
  stackedPad = null,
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
  const { hasJoystick, hasZoom } = describeCameraSections({ features, aiConfigured, aiTracking, isAdmin, presets, onResetPtz });
  const showFocusRow = isAdmin && hasFocus;
  const showToggles = isAdmin && (hasFocus || hasAiTracking);
  const zoomFraction = zoomMax > zoomMin ? (zoom - zoomMin) / (zoomMax - zoomMin) : 0;

  // The video width is computed at runtime from the measured space (cameraLayout.ts), which CSS cannot derive on its
  // own. Passed as a custom property rather than an inline width so the stylesheet still owns the layout (documented
  // exception to the no-inline-style rule in code-style.md).
  const layoutStyle = {
    "--camera-video-max-width": `${videoMaxWidthRem}rem`,
    ...(joystickSizeRem !== null ? { "--camera-joystick-size": `${joystickSizeRem}rem` } : {}),
  } as CSSProperties;

  // ── The parts ──

  const selector = cameraSelector ? (
    <div className="camera-area-selector" data-testid={TEST_ID_CAMERA_SELECTOR_AREA}>
      {cameraSelector}
    </div>
  ) : null;

  const resetButton = onResetPtz ? (
    <IonButton
      data-testid={TEST_ID_CAMERA_RESET_PTZ_BUTTON}
      data-state={resetPtzPending ? "pending" : resetPtzDisabled ? "disabled" : "ready"}
      size="small"
      color="medium"
      disabled={resetPtzDisabled || resetPtzPending}
      onClick={onResetPtz}
      className="camera-reset-ptz-button"
    >
      {resetPtzPending ? <IonSpinner name="crescent" /> : "Reset PTZ"}
    </IonButton>
  ) : null;

  // The re-home takes tens of seconds; say so, or a volunteer will assume it hung and tap again.
  const resetHint =
    onResetPtz && (resetPtzPending || resetPtzDisabledReason) ? (
      <span className="camera-reset-ptz-hint" data-testid={TEST_ID_CAMERA_RESET_PTZ_HINT}>
        {resetPtzPending ? "Camera is re-homing (up to a minute)…" : resetPtzDisabledReason}
      </span>
    ) : null;

  // A 16:9 box that fills the width it is given; the framing grid is drawn on the box so it lines up with the picture.
  const video = (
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
  );

  const joystick = hasJoystick ? (
    <div className="camera-area-pad camera-pad" data-testid={TEST_ID_CAMERA_PAD}>
      <PtzJoystick onStart={onJoystickStart} onMove={onJoystickMove} onStop={onJoystickStop} disabled={{ pan: !hasPan, tilt: !hasTilt }} />
    </div>
  ) : null;

  // Presets scroll inside their own box (Req 8.1): they never take height from the joystick or the video.
  const presetList =
    presets.length > 0 ? (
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
    ) : null;

  const zoomSlider = hasZoom ? (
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
          value={zoomFraction}
          onChange={(_, newValue) => {
            // Map 0-1 user percentage to the camera's actual zoom range
            const mapped = zoomMin + (newValue as number) * (zoomMax - zoomMin);
            onZoomChange(mapped);
          }}
        />
      </div>
      <span className="camera-zoom-value">{Math.round(zoomFraction * 100)}%</span>
    </div>
  ) : null;

  // Focus and the toggles are administrator controls, so they come last and never push the volunteer controls around.
  const extras =
    showFocusRow || showToggles ? (
      <div className="camera-area-secondary camera-controls-secondary" data-testid={TEST_ID_CAMERA_SECONDARY}>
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
    ) : null;

  // ── The arrangements ──

  if (layout === "wide") {
    return (
      <div className="camera-layout" data-testid={TEST_ID_CAMERA_CONTROLS} data-layout="wide" style={layoutStyle}>
        <div className="camera-wide-main">
          {/* Row 1: the video, then the camera selector with Reset PTZ stacked under it. */}
          <div className="camera-wide-top">
            {video}
            <div className="camera-wide-side">
              <div className="camera-wide-side-scroll">
                {selector}
                {(resetButton || resetHint) && (
                  <div className="camera-reset-ptz-row">
                    {resetButton}
                    {resetHint}
                  </div>
                )}
                {extras}
              </div>
            </div>
          </div>
          {/* Row 2: the presets (two columns, scroll) take what the joystick leaves; the joystick is square and as large as the height allows. */}
          {(joystick || presetList) && (
            <div className="camera-wide-bottom">
              {presetList}
              {joystick}
            </div>
          )}
        </div>
        {zoomSlider}
      </div>
    );
  }

  // Which parts share the area under the video decides the grid areas (see the stacked section of shared.css).
  const padKind = joystick && presetList ? (stackedPad ?? "beside") : joystick ? "joystick-only" : presetList ? "presets-only" : "video-only";

  return (
    <div className="camera-layout" data-testid={TEST_ID_CAMERA_CONTROLS} data-layout="stacked" style={layoutStyle}>
      {(selector || resetButton) && (
        <div className="camera-stacked-header">
          {selector}
          {resetButton}
          {resetHint}
        </div>
      )}
      <div className="camera-stacked-body" data-pad={padKind} data-zoom={hasZoom ? "present" : "absent"}>
        <div className="camera-stacked-video">{video}</div>
        {presetList && <div className="camera-stacked-presets">{presetList}</div>}
        {joystick && <div className="camera-stacked-joystick">{joystick}</div>}
        {zoomSlider && <div className="camera-stacked-zoom">{zoomSlider}</div>}
      </div>
      {extras}
    </div>
  );
}
