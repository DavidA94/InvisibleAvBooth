import { useRef } from "react";
import type { ReactNode } from "react";
import { CameraControls, describeCameraSections } from "./CameraControls";
import type { CameraControlsProps } from "./CameraControls";
import { useElementSize } from "../../hooks/useElementSize";
import { computeCameraLayout, MAX_VIDEO_WIDTH_REM, MIN_VIDEO_WIDTH_REM } from "../../utils/cameraLayout";
import { pxToRem } from "../../utils/rem";
import { TEST_ID_CAMERA_MODAL_BODY } from "../../constants/testIds";

export type CameraModalContentProps = Omit<CameraControlsProps, "layout" | "videoMaxWidthRem" | "joystickSizeRem" | "stackedPad">;

/**
 * The camera controls inside the "Camera Control" modal (video-control-and-preview Req 4.8).
 *
 * It measures its OWN width, so the modal picks its layout from the modal's size and not the widget's: a phone
 * in portrait gets the stacked layout, a tablet in landscape the wide one, and every control is visible either
 * way. It is a separate component because the modal only exists while open: the size hook needs an element that
 * is mounted with the component that observes it.
 *
 * The modal's height follows its content, so only the width decides (heightRem = null). The modal never falls
 * back to the preview-only layout: it is where the controls are, so a very narrow one stacks at the minimum
 * video width and scrolls.
 */
export function CameraModalContent(props: CameraModalContentProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(ref);
  const sections = describeCameraSections(props);
  const layout = computeCameraLayout({
    widthRem: width > 0 ? pxToRem(width) : MAX_VIDEO_WIDTH_REM,
    heightRem: null,
    presetCount: sections.presetCount,
    hasJoystick: sections.hasJoystick,
    hasZoom: sections.hasZoom,
    hasReset: sections.hasReset,
    extrasRem: sections.extrasRem,
  });

  return (
    <div ref={ref} className="camera-modal-body" data-testid={TEST_ID_CAMERA_MODAL_BODY}>
      <CameraControls
        {...props}
        layout={layout.mode === "wide" ? "wide" : "stacked"}
        videoMaxWidthRem={layout.videoMaxWidthRem ?? Math.max(MIN_VIDEO_WIDTH_REM, pxToRem(width))}
        joystickSizeRem={layout.joystickRem}
        stackedPad={layout.stackedPad}
      />
    </div>
  );
}
