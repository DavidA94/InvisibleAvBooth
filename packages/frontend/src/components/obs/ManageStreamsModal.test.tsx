import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ManageStreamsModal } from "./ManageStreamsModal";
import { useStore } from "../../store";
import { INITIAL_OBS_STATE } from "../../store/obsSlice";
import {
  TEST_ID_MANAGE_STREAMS_MODAL,
  TEST_ID_PLATFORM_ROW,
  TEST_ID_PLATFORM_START_ALL,
  TEST_ID_PLATFORM_STOP_ALL,
  TEST_ID_PLATFORM_START_SINGLE,
  TEST_ID_PLATFORM_STOP_SINGLE,
  TEST_ID_PLATFORM_PRIVACY_SELECT,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
} from "../../constants/testIds";

// react-select does not render usefully in jsdom; a native <select> keeps the same value/onChange contract.
vi.mock("react-select", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: ({ options, onChange, value }: any) => {
    const opts = options as Array<{ value: string; label: string }>;
    return (
      <select
        data-testid="mock-privacy-select"
        value={value?.value ?? ""}
        onChange={(e: { target: { value: string } }) => {
          const opt = opts.find((o) => o.value === e.target.value);
          if (opt) onChange(opt);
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

const mockEmit = vi.fn();
vi.mock("../../providers/SocketProvider", () => ({
  useSocket: () => ({ emit: mockEmit }),
}));

function resetStore(platformStates = new Map<string, { state: string; error?: string }>(), role: "ADMIN" | "AvPowerUser" | "AvVolunteer" = "ADMIN"): void {
  useStore.setState({
    user: { id: "u1", username: "admin", role },
    obsState: { ...INITIAL_OBS_STATE, connected: true },
    obsPending: false,
    manifest: {},
    interpolatedStreamTitle: "",
    notifications: [],
    platformStates: platformStates as ReturnType<typeof useStore.getState>["platformStates"],
    relayState: { running: false, obsConnected: false },
    platformReadiness: [{ platformType: "youtube", label: "YouTube", healthy: true, privacyRequired: true, privacy: "unlisted" }],
    platformHealth: new Map(),
  });
}

beforeEach(() => {
  resetStore();
  vi.clearAllMocks();
});

describe("ManageStreamsModal", () => {
  it("does not render when closed", () => {
    render(<ManageStreamsModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId(TEST_ID_MANAGE_STREAMS_MODAL)).not.toBeInTheDocument();
  });

  it("shows empty state when no platforms configured", () => {
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_MANAGE_STREAMS_MODAL)).toHaveTextContent("No streaming platforms configured");
  });

  it("renders platform rows with pretty names", () => {
    resetStore(
      new Map([
        ["youtube", { state: "idle" }],
        ["facebook", { state: "streaming" }],
      ]),
    );
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    const rows = screen.getAllByTestId(TEST_ID_PLATFORM_ROW);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("YouTube");
    expect(rows[1]).toHaveTextContent("Facebook");
  });

  it("shows privacy label for YouTube", () => {
    resetStore(new Map([["youtube", { state: "idle" }]]), "AvVolunteer");
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_PLATFORM_ROW)).toHaveTextContent("(Unlisted)");
  });

  it("shows Start Stream button for idle platform", () => {
    resetStore(new Map([["youtube", { state: "idle" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_PLATFORM_START_SINGLE)).toBeInTheDocument();
  });

  it("shows Stop Stream button for streaming platform", () => {
    resetStore(new Map([["youtube", { state: "streaming" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_PLATFORM_STOP_SINGLE)).toBeInTheDocument();
  });

  it("shows step-level progress message during starting", () => {
    resetStore(new Map([["youtube", { state: "starting", error: "Creating broadcast…" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_PLATFORM_ROW)).toHaveTextContent("Creating broadcast…");
  });

  it("shows error message for error state", () => {
    resetStore(new Map([["youtube", { state: "error", error: "API quota exceeded" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    expect(screen.getByTestId(TEST_ID_PLATFORM_ROW)).toHaveTextContent("API quota exceeded");
  });

  it("disables Start All when any platform is streaming", () => {
    resetStore(new Map([["youtube", { state: "streaming" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    const btn = screen.getByTestId(TEST_ID_PLATFORM_START_ALL);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables Stop All when no platform is streaming", () => {
    resetStore(new Map([["youtube", { state: "idle" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    const btn = screen.getByTestId(TEST_ID_PLATFORM_STOP_ALL);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends startAll command after confirmation", async () => {
    const user = userEvent.setup();
    resetStore(new Map([["youtube", { state: "idle" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    await user.click(screen.getByTestId(TEST_ID_PLATFORM_START_ALL));
    await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(mockEmit).toHaveBeenCalledWith("cts:platform:command", { type: "startAll", privacyByPlatform: { youtube: "unlisted" } }, expect.any(Function));
  });

  it("sends stopAll command after confirmation", async () => {
    const user = userEvent.setup();
    resetStore(new Map([["youtube", { state: "streaming" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    await user.click(screen.getByTestId(TEST_ID_PLATFORM_STOP_ALL));
    await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(mockEmit).toHaveBeenCalledWith("cts:platform:command", { type: "stopAll" }, expect.any(Function));
  });

  it("sends startPlatform command for individual start after confirmation", async () => {
    const user = userEvent.setup();
    resetStore(new Map([["youtube", { state: "idle" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    await user.click(screen.getByTestId(TEST_ID_PLATFORM_START_SINGLE));
    await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(mockEmit).toHaveBeenCalledWith(
      "cts:platform:command",
      { type: "startPlatform", platformType: "youtube", privacy: "unlisted" },
      expect.any(Function),
    );
  });

  it("sends stopPlatform command for individual stop after confirmation", async () => {
    const user = userEvent.setup();
    resetStore(new Map([["youtube", { state: "streaming" }]]));
    render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
    await user.click(screen.getByTestId(TEST_ID_PLATFORM_STOP_SINGLE));
    await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(mockEmit).toHaveBeenCalledWith("cts:platform:command", { type: "stopPlatform", platformType: "youtube" }, expect.any(Function));
  });
  describe("privacy sent with each start", () => {
    function chooseOverride(value: string): void {
      fireEvent.change(screen.getByTestId("mock-privacy-select"), { target: { value } });
    }

    async function startAll(user: ReturnType<typeof userEvent.setup>): Promise<void> {
      await user.click(screen.getByTestId(TEST_ID_PLATFORM_START_ALL));
      await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    }

    const startCommands = (): unknown[] => mockEmit.mock.calls.map((call) => call[1]);

    it("sends the chosen privacy with startAll", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["youtube", { state: "idle" }]]));
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      chooseOverride("public");
      await startAll(user);
      expect(startCommands()).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "public" } }]);
    });

    it("sends the chosen privacy with an individual start", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["youtube", { state: "idle" }]]));
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      chooseOverride("private");
      await user.click(screen.getByTestId(TEST_ID_PLATFORM_START_SINGLE));
      await user.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
      expect(startCommands()).toEqual([{ type: "startPlatform", platformType: "youtube", privacy: "private" }]);
    });

    it("sends the shown prefill when the dropdown was not changed", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["youtube", { state: "idle" }]]));
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      await startAll(user);
      expect(startCommands()).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "unlisted" } }]);
    });

    it("a volunteer has no dropdown but still sends the shown privacy", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["youtube", { state: "idle" }]]), "AvVolunteer");
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      expect(screen.queryByTestId(TEST_ID_PLATFORM_PRIVACY_SELECT)).not.toBeInTheDocument();
      await startAll(user);
      expect(startCommands()).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "unlisted" } }]);
    });

    it("sends no privacy for a Facebook Page and the chosen one for YouTube", async () => {
      const user = userEvent.setup();
      resetStore(
        new Map([
          ["youtube", { state: "idle" }],
          ["facebook", { state: "idle" }],
        ]),
      );
      useStore.setState({
        platformReadiness: [
          { platformType: "youtube", label: "YouTube", healthy: true, privacyRequired: true, privacy: "unlisted" },
          { platformType: "facebook", label: "Facebook", healthy: true, privacyRequired: false },
        ],
      });
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      chooseOverride("public");
      await startAll(user);
      expect(startCommands()).toEqual([{ type: "startAll", privacyByPlatform: { youtube: "public" } }]);
    });

    it("sends the chosen value for a Facebook profile", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["facebook", { state: "idle" }]]));
      useStore.setState({ platformReadiness: [{ platformType: "facebook", label: "Facebook", healthy: true, privacyRequired: true, privacy: "SELF" }] });
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      chooseOverride("EVERYONE");
      await startAll(user);
      expect(startCommands()).toEqual([{ type: "startAll", privacyByPlatform: { facebook: "EVERYONE" } }]);
    });

    it("clears the choice after it is sent so the next start uses the prefill", async () => {
      const user = userEvent.setup();
      resetStore(new Map([["youtube", { state: "idle" }]]));
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      chooseOverride("public");
      await startAll(user);
      expect(screen.getByTestId("mock-privacy-select")).toHaveValue("unlisted");

      await startAll(user);
      expect(startCommands()).toEqual([
        { type: "startAll", privacyByPlatform: { youtube: "public" } },
        { type: "startAll", privacyByPlatform: { youtube: "unlisted" } },
      ]);
    });

    it("hides the dropdown while streaming and shows the privacy the backend reports", () => {
      resetStore(new Map([["youtube", { state: "streaming" }]]));
      useStore.setState({ platformReadiness: [{ platformType: "youtube", label: "YouTube", healthy: true, privacyRequired: true, privacy: "public" }] });
      render(<ManageStreamsModal isOpen={true} onClose={vi.fn()} />);
      expect(screen.queryByTestId(TEST_ID_PLATFORM_PRIVACY_SELECT)).not.toBeInTheDocument();
      expect(screen.getByTestId(TEST_ID_PLATFORM_ROW)).toHaveTextContent("(Public)");
    });
  });
});
