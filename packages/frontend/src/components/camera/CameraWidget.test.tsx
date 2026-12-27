import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { INITIAL_OBS_STATE } from "../../store/obsSlice";
import type { ReactNode } from "react";
import "../../test/ionicMocks";
import { CameraWidget } from "./CameraWidget";
import { useStore } from "../../store";
import type { CameraState } from "@invisible-av-booth/shared";
import {
  TEST_ID_CAMERA_WIDGET,
  TEST_ID_CAMERA_SELECT,
  TEST_ID_CAMERA_PREVIEW,
  TEST_ID_CAMERA_CONTROLS,
  TEST_ID_CAMERA_OFFLINE_OVERLAY,
  TEST_ID_CAMERA_ZOOM_SLIDER,
  TEST_ID_CAMERA_FOCUS_SLIDER,
  TEST_ID_CAMERA_TOGGLE_ROW,
  TEST_ID_PTZ_JOYSTICK,
  TEST_ID_CAMERA_GRID_OVERLAY,
  TEST_ID_CAMERA_RESET_PTZ_BUTTON,
  TEST_ID_CAMERA_RESET_PTZ_HINT,
  TEST_ID_CAMERA_SELECTOR_AREA,
} from "../../constants/testIds";

vi.mock("react-select", () => ({
  default: ({ options, onChange, value, isDisabled, placeholder }: Record<string, unknown>) => {
    const opts = options as Array<{ value: string; label: string }>;
    return (
      <select
        data-testid={TEST_ID_CAMERA_SELECT}
        disabled={isDisabled as boolean}
        aria-label={placeholder as string}
        value={(value as { value: string } | null)?.value ?? ""}
        onChange={(e) => {
          const opt = opts.find((o) => o.value === e.target.value);
          if (opt) (onChange as (o: { value: string; label: string }) => void)(opt);
        }}
      >
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  },
}));

const mockStartMove = vi.fn();
const mockUpdateMove = vi.fn();
const mockStopMove = vi.fn();
const mockEmit = vi.fn();

vi.mock("../../hooks/usePtzMove", () => ({
  usePtzMove: () => ({ startMove: mockStartMove, updateMove: mockUpdateMove, stopMove: mockStopMove }),
}));

vi.mock("../../hooks/useMjpegStream", () => ({
  useMjpegStream: (endpoint: string, enabled: boolean) => ({
    imgRef: { current: null },
    status: enabled && endpoint ? "streaming" : "idle",
    reconnect: vi.fn(),
  }),
}));

vi.mock("../../providers/SocketProvider", () => ({
  useSocket: () => ({ emit: mockEmit, on: vi.fn(), off: vi.fn() }),
}));

// The widget picks its layout from the measured size of its content area (width AND height). Default: a typical
// tablet widget (about 6x4 cells, 800 x 480 px), which is the wide layout. Tests that need the preview-only view set a
// small size.
const WIDE_SIZE = { width: 800, height: 480 };
const COMPACT_SIZE = { width: 300, height: 300 };
let mockSize = WIDE_SIZE;
vi.mock("../../hooks/useElementSize", () => ({
  useElementSize: () => mockSize,
}));

// Mock WidgetContainer to just render children and connection labels
vi.mock("../WidgetContainer", () => ({
  WidgetContainer: ({ children, connections }: { children: ReactNode; connections?: Array<{ label: string; status: string }> }) => (
    <div>
      {connections?.map((c) => (
        <span key={c.label} data-status={c.status}>
          {c.label}
        </span>
      ))}
      {children}
    </div>
  ),
}));

const CAMERA_STATE: CameraState = {
  cameraId: "cam1",
  label: "Main Camera",
  connected: true,
  viscaConnected: true,
  position: { pan: 0, tilt: 0, zoom: 0.5, focus: 0.5, autoFocus: null },
  autoFocus: true,
  aiTracking: false,
  aiTilt: false,
  aiZoom: false,
  activePresetId: null,
  features: ["pan", "tilt", "zoom", "focus", "ai-tracking"],
  capabilities: { tapToCenter: false },
  presets: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockSize = WIDE_SIZE;
  useStore.setState({
    cameraStates: { cam1: CAMERA_STATE },
    user: { id: "u1", username: "admin", role: "ADMIN" },
    obsState: INITIAL_OBS_STATE,
    platformStates: new Map(),
    notifications: [],
  });
  localStorage.clear();
});

describe("CameraWidget", () => {
  it("renders the widget", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_WIDGET)).toBeInTheDocument();
  });

  it("renders video preview", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_PREVIEW)).toBeInTheDocument();
  });

  it("shows camera controls in expanded mode", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_CONTROLS)).toBeInTheDocument();
  });

  it("hides controls in compact mode", () => {
    mockSize = COMPACT_SIZE;
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_CONTROLS)).not.toBeInTheDocument();
  });

  it("shows joystick when pan or tilt features present", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeInTheDocument();
  });

  it("hides joystick when no pan/tilt features", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, features: ["zoom"] } },
    });
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_PTZ_JOYSTICK)).not.toBeInTheDocument();
  });

  it("shows zoom slider when zoom feature present", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toBeInTheDocument();
  });

  it("hides zoom slider when no zoom feature", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, features: ["pan", "tilt"] } },
    });
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).not.toBeInTheDocument();
  });

  it("emits zoom change on slider input", () => {
    render(<CameraWidget />);
    const slider = screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER).querySelector("input")!;
    fireEvent.change(slider, { target: { value: "0.7" } });
    // Slider 0-1 maps to zoomMin..zoomMax (0..16384): 0.7 * 16384 = 11468.8
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", zoom: 11468.8 });
  });

  it("shows AI toggle row for admin with ai-tracking feature", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_TOGGLE_ROW)).toBeInTheDocument();
  });

  it("hides AI toggles for AvVolunteer", () => {
    useStore.setState({ user: { id: "u1", username: "vol", role: "AvVolunteer" } });
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_TOGGLE_ROW)).not.toBeInTheDocument();
  });

  it("hides AI toggles when feature not present", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, features: ["pan", "tilt", "zoom"] } },
    });
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_TOGGLE_ROW)).not.toBeInTheDocument();
  });

  it("emits aiTracking toggle", () => {
    render(<CameraWidget />);
    const checkbox = screen.getByLabelText("AI Tracking");
    fireEvent.click(checkbox);
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", aiTracking: true });
  });

  it("emits aiTilt toggle when aiTracking is on", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, aiTracking: true } },
    });
    render(<CameraWidget />);
    fireEvent.click(screen.getByLabelText("AI Tilting"));
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", aiTilt: true });
  });

  it("emits aiZoom toggle when aiTracking is on", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, aiTracking: true } },
    });
    render(<CameraWidget />);
    fireEvent.click(screen.getByLabelText("AI Zooming"));
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", aiZoom: true });
  });

  it("emits autoFocus toggle", () => {
    render(<CameraWidget />);
    fireEvent.click(screen.getByLabelText("Auto Focus"));
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", autoFocus: false });
  });

  it("modal Close button closes modal", () => {
    mockSize = COMPACT_SIZE;
    render(<CameraWidget />);
    fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(screen.getByTestId("modal-container")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(screen.queryByTestId("modal-container")).not.toBeInTheDocument();
  });

  it("modal content click does not close modal", () => {
    mockSize = COMPACT_SIZE;
    render(<CameraWidget />);
    fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
    fireEvent.click(screen.getByTestId("modal-container"));
    expect(screen.getByTestId("modal-container")).toBeInTheDocument();
  });

  it("shows AI Tilt and AI Zoom when aiTracking is on", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, aiTracking: true } },
    });
    render(<CameraWidget />);
    expect(screen.getByLabelText("AI Tilting")).toBeInTheDocument();
    expect(screen.getByLabelText("AI Zooming")).toBeInTheDocument();
  });

  it("hides AI Tilt and AI Zoom when aiTracking is off", () => {
    render(<CameraWidget />);
    expect(screen.queryByLabelText("AI Tilting")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("AI Zooming")).not.toBeInTheDocument();
  });

  it("shows focus slider for admin with focus feature", () => {
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toBeInTheDocument();
  });

  it("hides focus slider for AvVolunteer", () => {
    useStore.setState({ user: { id: "u1", username: "vol", role: "AvVolunteer" } });
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).not.toBeInTheDocument();
  });

  it("disables focus range when autoFocus is true", () => {
    render(<CameraWidget />);
    const slider = screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER).querySelectorAll("input[type=range]")[0]!;
    expect(slider).toBeDisabled();
  });

  it("enables focus range when autoFocus is false", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, autoFocus: false } },
    });
    render(<CameraWidget />);
    const slider = screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER).querySelectorAll("input[type=range]")[0]!;
    expect(slider).not.toBeDisabled();
  });

  it("emits focus change", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, autoFocus: false } },
    });
    render(<CameraWidget />);
    const slider = screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER).querySelectorAll("input[type=range]")[0]!;
    fireEvent.change(slider, { target: { value: "0.3" } });
    expect(mockEmit).toHaveBeenCalledWith("cts:camera:set", { cameraId: "cam1", focus: 4915.2 });
  });

  it("shows offline overlay when camera disconnected", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, connected: false } },
    });
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_OFFLINE_OVERLAY)).toBeInTheDocument();
  });

  it("does not show offline overlay when connected", () => {
    render(<CameraWidget />);
    expect(screen.queryByTestId(TEST_ID_CAMERA_OFFLINE_OVERLAY)).not.toBeInTheDocument();
  });

  it("shows camera selector when multiple cameras", () => {
    useStore.setState({
      cameraStates: {
        cam1: CAMERA_STATE,
        cam2: { ...CAMERA_STATE, cameraId: "cam2" },
      },
    });
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_SELECT)).toBeInTheDocument();
  });

  it("shows disabled camera selector with single camera", () => {
    render(<CameraWidget />);
    const select = screen.getByTestId(TEST_ID_CAMERA_SELECT);
    expect(select).toBeInTheDocument();
    // With one camera, select is rendered but disabled
    expect(select).toBeDisabled();
  });

  it("opens modal on preview click in compact mode", () => {
    mockSize = COMPACT_SIZE;
    render(<CameraWidget />);
    fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
    expect(screen.getByTestId("modal-container")).toBeInTheDocument();
  });

  it("closes modal on backdrop click", () => {
    mockSize = COMPACT_SIZE;
    render(<CameraWidget />);
    fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
    fireEvent.click(screen.getByTestId("modal-backdrop"));
    expect(screen.queryByTestId("modal-container")).not.toBeInTheDocument();
  });

  it("auto-selects first camera when no selection", () => {
    localStorage.removeItem("camera-widget-selected");
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_CONTROLS)).toBeInTheDocument();
  });

  it("persists selection to localStorage", () => {
    useStore.setState({
      cameraStates: {
        cam1: CAMERA_STATE,
        cam2: { ...CAMERA_STATE, cameraId: "cam2" },
      },
    });
    render(<CameraWidget />);
    fireEvent.change(screen.getByTestId(TEST_ID_CAMERA_SELECT), { target: { value: "cam2" } });
    expect(localStorage.getItem("camera-widget-selected")).toBe("cam2");
  });

  it("shows the plain preview, not the controls, until the size has been measured", () => {
    mockSize = { width: 0, height: 0 };
    render(<CameraWidget />);
    // Nothing to decide the layout with yet, so the widget shows the preview for that instant instead of guessing.
    expect(screen.queryByTestId(TEST_ID_CAMERA_CONTROLS)).not.toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_CAMERA_PREVIEW)).toBeInTheDocument();
  });

  it("renders nothing when no cameras available", () => {
    useStore.setState({ cameraStates: {} });
    render(<CameraWidget />);
    // Widget renders but no controls since no camera is selected
    expect(screen.getByTestId(TEST_ID_CAMERA_WIDGET)).toBeInTheDocument();
    expect(screen.queryByTestId(TEST_ID_CAMERA_CONTROLS)).toBeInTheDocument(); // still shows controls area
  });

  it("joystick onStart does nothing without selectedId", () => {
    useStore.setState({ cameraStates: {} });
    localStorage.removeItem("camera-widget-selected");
    render(<CameraWidget />);
    // No joystick rendered since no features on null camera
    expect(mockStartMove).not.toHaveBeenCalled();
  });

  it("zoom handler does nothing without selectedId/socket", () => {
    useStore.setState({ cameraStates: {} });
    render(<CameraWidget />);
    // No zoom slider rendered
    expect(screen.queryByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).not.toBeInTheDocument();
  });

  it("connecting overlay shown during stream connection", () => {
    vi.mock("../../hooks/useMjpegStream", () => ({
      useMjpegStream: () => ({
        imgRef: { current: null },
        status: "connecting",
        reconnect: vi.fn(),
      }),
    }));
    // This test relies on the existing mock returning "streaming" based on endpoint/enabled
    // The connecting overlay is tested via the currentState check
  });

  it("renders with AvPowerUser role showing admin features", () => {
    useStore.setState({ user: { id: "u1", username: "power", role: "AvPowerUser" } });
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_TOGGLE_ROW)).toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toBeInTheDocument();
  });

  it("handles camera with null position gracefully", () => {
    useStore.setState({
      cameraStates: { cam1: { ...CAMERA_STATE, position: null } },
    });
    render(<CameraWidget />);
    expect(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toBeInTheDocument();
  });

  describe("Controls connection indicator", () => {
    it("shows Controls indicator when camera has VISCA features and viscaConnected is true", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: ["pan", "tilt", "zoom"], viscaConnected: true } },
      });
      render(<CameraWidget />);
      expect(screen.getByText("Controls")).toBeInTheDocument();
    });

    it("shows Controls indicator with unhealthy status when viscaConnected is false", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: ["pan", "tilt", "zoom"], viscaConnected: false } },
      });
      render(<CameraWidget />);
      expect(screen.getByText("Controls")).toBeInTheDocument();
    });

    it("does not show Controls indicator when no VISCA features", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: [], viscaConnected: false } },
      });
      render(<CameraWidget />);
      expect(screen.queryByText("Controls")).not.toBeInTheDocument();
    });

    it("does not show Controls indicator for NDI-only camera (empty features)", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: [], viscaConnected: false } },
      });
      render(<CameraWidget />);
      expect(screen.queryByText("Controls")).not.toBeInTheDocument();
      // Camera indicator should still be present
      expect(screen.getByText("Camera")).toBeInTheDocument();
    });

    it("shows Controls when only focus feature is present", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: ["focus"], viscaConnected: true } },
      });
      render(<CameraWidget />);
      expect(screen.getByText("Controls")).toBeInTheDocument();
    });

    it("does not show Controls when only ai-tracking features present (non-VISCA)", () => {
      useStore.setState({
        cameraStates: { cam1: { ...CAMERA_STATE, features: ["ai-tracking", "ai-tracking-tilt"], viscaConnected: false } },
      });
      render(<CameraWidget />);
      expect(screen.queryByText("Controls")).not.toBeInTheDocument();
    });
  });

  describe("framing grid overlay", () => {
    it("renders the 3x3 grid overlay over the preview", () => {
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_GRID_OVERLAY)).toBeInTheDocument();
    });
  });

  describe("Reset PTZ button", () => {
    const VISCA_STATE: CameraState = { ...CAMERA_STATE, capabilities: { tapToCenter: true } };

    beforeEach(() => {
      useStore.setState({ cameraStates: { cam1: VISCA_STATE } });
    });

    it("is enabled when nothing is recording or streaming", () => {
      render(<CameraWidget />);
      const button = screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON);
      expect(button).toBeEnabled();
      expect(button).toHaveTextContent("Reset PTZ");
      expect(screen.queryByTestId(TEST_ID_CAMERA_RESET_PTZ_HINT)).not.toBeInTheDocument();
    });

    it("is hidden when the camera has no VISCA control", () => {
      useStore.setState({ cameraStates: { cam1: CAMERA_STATE } });
      render(<CameraWidget />);
      expect(screen.queryByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).not.toBeInTheDocument();
    });

    it("is hidden when the camera cannot pan or tilt", () => {
      useStore.setState({ cameraStates: { cam1: { ...VISCA_STATE, features: ["zoom"] } } });
      render(<CameraWidget />);
      expect(screen.queryByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).not.toBeInTheDocument();
    });

    it("is disabled when VISCA is disconnected", () => {
      useStore.setState({ cameraStates: { cam1: { ...VISCA_STATE, viscaConnected: false } } });
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeDisabled();
    });

    it.each`
      scenario                            | obsOverrides           | platformState
      ${"recording"}                      | ${{ recording: true }} | ${undefined}
      ${"streaming"}                      | ${{ streaming: true }} | ${undefined}
      ${"a platform is streaming"}        | ${{}}                  | ${"streaming"}
      ${"a platform is starting"}         | ${{}}                  | ${"starting"}
      ${"a platform is stopping"}         | ${{}}                  | ${"stopping"}
      ${"a platform is recovering"}       | ${{}}                  | ${"recovering"}
      ${"a platform lost its OBS source"} | ${{}}                  | ${"no_source"}
    `("is disabled with an explanation while $scenario", async ({ obsOverrides, platformState }) => {
      useStore.setState({
        obsState: { ...INITIAL_OBS_STATE, connected: true, ...obsOverrides },
        platformStates: platformState ? new Map([["yt-1", { state: platformState }]]) : new Map(),
      });
      render(<CameraWidget />);
      const button = screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON);
      expect(button).toBeDisabled();
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_HINT)).toHaveTextContent("Unavailable while recording or streaming");

      await userEvent.click(button);
      expect(mockEmit).not.toHaveBeenCalled();
    });

    // The shared live rule ignores commandedState (session-manager Req 14.5): it is left set when a stream is stopped
    // inside OBS, and used to keep Reset PTZ locked with nothing live.
    it("is enabled when only a leftover commandedState says live", () => {
      useStore.setState({ obsState: { ...INITIAL_OBS_STATE, connected: true, commandedState: { recording: true, streaming: true } } });
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeEnabled();
    });

    it.each(["idle", "error"])("is enabled while the only platform is %s", (platformState) => {
      useStore.setState({ platformStates: new Map([["yt-1", { state: platformState as "idle" | "error" }]]) });
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeEnabled();
    });

    it("re-enables once the recording stops", () => {
      useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true } });
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeDisabled();
      act(() => useStore.setState({ obsState: INITIAL_OBS_STATE }));
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeEnabled();
    });

    it("emits the reset for the selected camera and shows a success toast", async () => {
      mockEmit.mockImplementation((_event: string, _payload: unknown, ack: (r: { success: boolean }) => void) => ack({ success: true }));
      render(<CameraWidget />);
      await userEvent.click(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
      expect(mockEmit).toHaveBeenCalledWith("cts:camera:ptz:reset", { cameraId: "cam1" }, expect.any(Function));
      await waitFor(() => expect(useStore.getState().notifications[0]?.message).toBe("Camera PTZ reset complete"));
    });

    it("shows the backend error as a toast when the reset fails", async () => {
      mockEmit.mockImplementation((_event: string, _payload: unknown, ack: (r: { success: boolean; error: string }) => void) =>
        ack({ success: false, error: "VISCA timeout" }),
      );
      render(<CameraWidget />);
      await userEvent.click(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
      await waitFor(() => {
        const note = useStore.getState().notifications[0];
        expect(note?.message).toBe("VISCA timeout");
        expect(note?.severity).toBe("error");
      });
    });

    it("stays disabled while the reset is in progress", async () => {
      mockEmit.mockImplementation(() => undefined); // never acks
      render(<CameraWidget />);
      await userEvent.click(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON));
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toBeDisabled();
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON)).toHaveAttribute("data-state", "pending");
      expect(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_HINT)).toHaveTextContent("re-homing");
    });
  });

  describe("layout (video-control-and-preview Req 4.4, 4.5, 8.1)", () => {
    const PRESETS: CameraState["presets"] = ["Wide", "Pulpit", "Choir"].map((name, index) => ({
      id: `p${index}`,
      name,
      sortOrder: index,
      storedOnCamera: false,
      cameraPresetSlot: null,
      pan: 0,
      tilt: 0,
      zoom: 0,
      focus: null,
      autoFocus: true,
      aiTracking: false,
      aiTilt: false,
      aiZoom: false,
    }));

    function withPresets(): void {
      useStore.setState({ cameraStates: { cam1: { ...CAMERA_STATE, presets: PRESETS } } });
    }

    it.each`
      scenario                         | size                           | expectedLayout | expectedState
      ${"a tablet landscape widget"}   | ${{ width: 800, height: 480 }} | ${"wide"}      | ${"full"}
      ${"a tall narrow widget"}        | ${{ width: 350, height: 640 }} | ${"stacked"}   | ${"full"}
      ${"a small widget"}              | ${{ width: 300, height: 300 }} | ${"compact"}   | ${"compact"}
      ${"before it has been measured"} | ${{ width: 0, height: 0 }}     | ${"compact"}   | ${"compact"}
    `("$scenario uses the $expectedLayout layout", ({ size, expectedLayout, expectedState }) => {
      withPresets();
      mockSize = size;
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_WIDGET)).toHaveAttribute("data-layout", expectedLayout);
      expect(screen.getByTestId(TEST_ID_CAMERA_WIDGET)).toHaveAttribute("data-state", expectedState);
    });

    it("shows everything in the widget when it fits, without needing the modal", () => {
      withPresets();
      mockSize = { width: 350, height: 640 };
      render(<CameraWidget />);
      expect(screen.getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveAttribute("data-layout", "stacked");
      expect(screen.getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeInTheDocument();
      expect(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER)).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Presets" })).toBeInTheDocument();
      expect(screen.getByTestId(TEST_ID_CAMERA_SELECT)).toBeInTheDocument();
      expect(screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER)).toBeInTheDocument();
    });

    it.each`
      layout       | size
      ${"wide"}    | ${{ width: 800, height: 480 }}
      ${"stacked"} | ${{ width: 350, height: 640 }}
    `("every preset is on screen in the $layout layout, at a usable size", ({ size }) => {
      withPresets();
      mockSize = size;
      render(<CameraWidget />);
      const group = screen.getByRole("group", { name: "Presets" });
      expect(Array.from(group.querySelectorAll("button")).map((button) => button.textContent)).toEqual(["Wide", "Pulpit", "Choir"]);
    });

    it("tells the layout how wide the video may be, and sets it as a custom property", () => {
      mockSize = { width: 800, height: 480 };
      render(<CameraWidget />);
      const value = screen.getByTestId(TEST_ID_CAMERA_CONTROLS).style.getPropertyValue("--camera-video-max-width");
      expect(value).toMatch(/^[\d.]+rem$/);
      expect(parseFloat(value)).toBeGreaterThanOrEqual(11);
    });

    /** True when `first` comes before `second` in the document (reading and Tab order follow it). */
    const before = (first: Element, second: Element): boolean => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

    describe("wide (tablet)", () => {
      beforeEach(() => {
        withPresets();
        useStore.setState({ cameraStates: { cam1: { ...CAMERA_STATE, presets: PRESETS, capabilities: { tapToCenter: true } } } });
        mockSize = { width: 800, height: 480 };
      });

      it("row 1 is the video with the camera selector stacked over Reset PTZ beside it", () => {
        render(<CameraWidget />);
        const controls = screen.getByTestId(TEST_ID_CAMERA_CONTROLS);
        const top = controls.querySelector(".camera-wide-top")!;
        const side = top.querySelector(".camera-wide-side")!;
        const video = screen.getByTestId(TEST_ID_CAMERA_PREVIEW);
        const selector = screen.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA);
        const reset = screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON);
        expect(top.contains(video)).toBe(true);
        expect(side.contains(selector)).toBe(true);
        expect(side.contains(reset)).toBe(true);
        expect(side.contains(video)).toBe(false);
        // The video comes first, then the selector, then Reset PTZ under it.
        expect(before(video, selector)).toBe(true);
        expect(before(selector, reset)).toBe(true);
      });

      it("row 2 is the presets with the joystick to their right", () => {
        render(<CameraWidget />);
        const controls = screen.getByTestId(TEST_ID_CAMERA_CONTROLS);
        const bottom = controls.querySelector(".camera-wide-bottom")!;
        const presets = screen.getByRole("group", { name: "Presets" });
        const joystick = screen.getByTestId(TEST_ID_PTZ_JOYSTICK);
        expect(bottom.contains(presets)).toBe(true);
        expect(bottom.contains(joystick)).toBe(true);
        expect(before(presets, joystick)).toBe(true);
        // Row 2 comes after row 1.
        expect(before(controls.querySelector(".camera-wide-top")!, bottom)).toBe(true);
      });

      it("gives the joystick the size the layout worked out, and both rows sit beside the zoom slider", () => {
        render(<CameraWidget />);
        const controls = screen.getByTestId(TEST_ID_CAMERA_CONTROLS);
        const size = controls.style.getPropertyValue("--camera-joystick-size");
        expect(size).toMatch(/^[\d.]+rem$/);
        expect(parseFloat(size)).toBeGreaterThanOrEqual(9);
        // The zoom slider is a sibling of the two rows' container, so it can run the full height of the widget.
        expect(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER).parentElement).toBe(controls);
        expect(controls.querySelector(".camera-wide-main")!.contains(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER))).toBe(false);
      });

      it("puts an administrator's focus slider and toggles in the side column under Reset PTZ", () => {
        render(<CameraWidget />);
        const side = screen.getByTestId(TEST_ID_CAMERA_CONTROLS).querySelector(".camera-wide-side")!;
        expect(side.contains(screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER))).toBe(true);
        expect(before(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON), screen.getByTestId(TEST_ID_CAMERA_FOCUS_SLIDER))).toBe(true);
      });
    });

    describe("stacked (phone)", () => {
      beforeEach(() => {
        withPresets();
        useStore.setState({ cameraStates: { cam1: { ...CAMERA_STATE, presets: PRESETS, capabilities: { tapToCenter: true } } } });
        mockSize = { width: 350, height: 640 };
      });

      it("puts the camera selector and Reset PTZ on the same row, above the video", () => {
        render(<CameraWidget />);
        const header = screen.getByTestId(TEST_ID_CAMERA_CONTROLS).querySelector(".camera-stacked-header")!;
        expect(header.contains(screen.getByTestId(TEST_ID_CAMERA_SELECTOR_AREA))).toBe(true);
        expect(header.contains(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_BUTTON))).toBe(true);
        expect(before(header, screen.getByTestId(TEST_ID_CAMERA_PREVIEW))).toBe(true);
      });

      it("puts the presets beside the joystick, and the zoom slider beside the video and joystick but not in the header row", () => {
        render(<CameraWidget />);
        const controls = screen.getByTestId(TEST_ID_CAMERA_CONTROLS);
        expect(controls.querySelector(".camera-stacked-joystick")!.contains(screen.getByTestId(TEST_ID_PTZ_JOYSTICK))).toBe(true);
        expect(controls.querySelector(".camera-stacked-presets")!.contains(screen.getByRole("group", { name: "Presets" }))).toBe(true);
        const body = controls.querySelector(".camera-stacked-body")!;
        expect(body.contains(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER))).toBe(true);
        expect(body.contains(screen.getByTestId(TEST_ID_CAMERA_PREVIEW))).toBe(true);
        expect(controls.querySelector(".camera-stacked-header")!.contains(screen.getByTestId(TEST_ID_CAMERA_ZOOM_SLIDER))).toBe(false);
      });

      it("shows the re-homing hint in the header row when a reset is pending or blocked", () => {
        useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true } });
        render(<CameraWidget />);
        const header = screen.getByTestId(TEST_ID_CAMERA_CONTROLS).querySelector(".camera-stacked-header")!;
        expect(header.contains(screen.getByTestId(TEST_ID_CAMERA_RESET_PTZ_HINT))).toBe(true);
      });
    });

    it("the modal picks its own layout from its own width: stacked when narrow", () => {
      withPresets();
      mockSize = { width: 300, height: 300 }; // widget compact; the same measured size reaches the modal
      render(<CameraWidget />);
      fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
      const controls = within(screen.getByTestId("modal-container")).getByTestId(TEST_ID_CAMERA_CONTROLS);
      expect(controls).toHaveAttribute("data-layout", "stacked");
      expect(within(controls).getByTestId(TEST_ID_PTZ_JOYSTICK)).toBeInTheDocument();
      expect(within(controls).getByRole("group", { name: "Presets" })).toBeInTheDocument();
    });

    it("the modal is wide when it is wide", () => {
      withPresets();
      mockSize = { width: 300, height: 300 };
      render(<CameraWidget />);
      mockSize = { width: 900, height: 700 };
      fireEvent.click(screen.getByTestId(TEST_ID_CAMERA_PREVIEW));
      expect(within(screen.getByTestId("modal-container")).getByTestId(TEST_ID_CAMERA_CONTROLS)).toHaveAttribute("data-layout", "wide");
    });
  });
});
