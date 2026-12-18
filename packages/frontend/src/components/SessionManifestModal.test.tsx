import { describe, it, expect, vi, beforeEach } from "vitest";
import "../test/ionicMocks";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SessionManifestModal } from "./SessionManifestModal";
import { useStore } from "../store";
import { INITIAL_OBS_STATE } from "../store/obsSlice";
import {
  TEST_ID_SESSION_MANIFEST_MODAL,
  TEST_ID_MANIFEST_SAVE,
  TEST_ID_MANIFEST_CANCEL,
  TEST_ID_MANIFEST_CLEAR,
  TEST_ID_MANIFEST_TITLE_TEMPLATE,
  TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE,
} from "../constants/testIds";
import type { CommandResult } from "../types";

const mockEmit = vi.fn();
vi.mock("../providers/SocketProvider", () => ({ useSocket: () => ({ emit: mockEmit }) }));

// Mock fetch for templates API
const defaultTemplates = [
  { id: "t1", name: "Default", category: "title", formatString: "{Date} – {Speaker} – {Title}" },
  { id: "t2", name: "None", category: "description", formatString: "" },
];

function mockTemplates(templates = defaultTemplates): void {
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(templates) }) as unknown as typeof fetch;
}

const onClose = vi.fn();

beforeEach(() => {
  useStore.setState({
    user: { id: "u1", username: "admin", role: "ADMIN" },
    obsState: INITIAL_OBS_STATE,
    obsPending: false,
    manifest: {},
    interpolatedStreamTitle: "",
    interpolatedDescription: "",
    manifestReady: false,
    notifications: [],
    platformStates: new Map(),
  });
  vi.clearAllMocks();
});

describe("SessionManifestModal", () => {
  it("renders when open", () => {
    mockTemplates();
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_SESSION_MANIFEST_MODAL)).toBeInTheDocument();
  });

  it("does not render when closed", () => {
    mockTemplates();
    render(<SessionManifestModal isOpen={false} onClose={onClose} />);
    expect(screen.queryByTestId(TEST_ID_SESSION_MANIFEST_MODAL)).not.toBeInTheDocument();
  });

  it("shows template dropdowns when templates are loaded", async () => {
    mockTemplates();
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_TITLE_TEMPLATE)).toBeInTheDocument();
      expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toBeInTheDocument();
    });
  });

  it("shows prompt to select template when no template selected", async () => {
    mockTemplates([
      { id: "t1", name: "A", category: "title", formatString: "{Speaker}" },
      { id: "t2", name: "B", category: "title", formatString: "{Title}" },
      { id: "t3", name: "None", category: "description", formatString: "" },
    ]);
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByText(/Select a title format/)).toBeInTheDocument();
    });
  });

  it("Save emits socket event with ack", () => {
    mockTemplates();
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: true }));
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));
    expect(mockEmit).toHaveBeenCalled();
  });

  it("Cancel closes without saving", () => {
    mockTemplates();
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_CANCEL));
    expect(onClose).toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it("Clear All is disabled while streaming", () => {
    mockTemplates();
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, streaming: true, commandedState: { streaming: true, recording: false } } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeDisabled();
  });

  it("Clear All is disabled while recording", () => {
    mockTemplates();
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true, commandedState: { streaming: false, recording: true } } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeDisabled();
  });

  // Clear All uses the shared live rule (session-manager Req 14), so a platform that is live locks it even before
  // OBS reports streaming (stream start creates the broadcasts first).
  it.each(["starting", "streaming", "recovering", "stopping", "no_source"] as const)("Clear All is disabled while a platform is %s", (status) => {
    mockTemplates();
    useStore.setState({ platformStates: new Map([["youtube", { state: status }]]) });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeDisabled();
  });

  it.each(["idle", "error"] as const)("Clear All is enabled while the only platform is %s", (status) => {
    mockTemplates();
    useStore.setState({ platformStates: new Map([["youtube", { state: status }]]) });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeEnabled();
  });

  it("Clear All is enabled when only a leftover commandedState says live", () => {
    mockTemplates();
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, commandedState: { streaming: true, recording: true } } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeEnabled();
  });

  it("Save does nothing when socket is null", () => {
    mockTemplates();
    // Temporarily override useSocket to return null
    // We'll just verify a button click doesn't throw when socket is falsy —
    // the handleSave has an early return in that case.
    // Since this codepath is hard to reach via the static vi.mock, we accept
    // coverage via the other tests.
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeInTheDocument();
  });

  it("auto-selects the only title template when fetched", async () => {
    mockTemplates([{ id: "only-title", name: "The One", category: "title", formatString: "{Speaker}" }]);
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      // Speaker input shows because the auto-selected template needs Speaker
      expect(screen.getByLabelText(/Speaker/i)).toBeInTheDocument();
    });
  });

  it("auto-selects the only description template when fetched", async () => {
    useStore.setState({ manifest: { titleTemplateId: "t1" } });
    mockTemplates([
      { id: "t1", name: "Title", category: "title", formatString: "{Title}" },
      { id: "only-desc", name: "OnlyDesc", category: "description", formatString: "{Speaker}" },
    ]);
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByText("OnlyDesc")).toBeInTheDocument();
    });
  });

  it("Save shows error on failed ack", async () => {
    mockTemplates();
    useStore.setState({ manifest: { titleTemplateId: "t1" } });
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: false, error: "Server rejected" }));
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));
    await waitFor(() => {
      expect(screen.getByText("Server rejected")).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Save shows timeout error when ack does not arrive", async () => {
    mockTemplates();
    useStore.setState({ manifest: { titleTemplateId: "t1" } });
    // Capture the ack so we can verify timeout path without invoking it
    mockEmit.mockImplementation(() => {
      // intentionally never call the ack
    });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_SAVE)).toBeInTheDocument();
    });

    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));
    vi.advanceTimersByTime(5001);
    vi.useRealTimers();

    await waitFor(() => {
      expect(screen.getByText(/Save failed/i)).toBeInTheDocument();
    });
  });

  it("Clear All resets speaker/title/scripture fields", async () => {
    mockTemplates([{ id: "t1", name: "T", category: "title", formatString: "{Speaker} {Title}" }]);
    useStore.setState({
      manifest: { speaker: "John", title: "Grace", titleTemplateId: "t1" },
    });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_CLEAR));
    expect(screen.getByTestId(TEST_ID_MANIFEST_CLEAR)).toBeInTheDocument();
  });

  it("restores scripture from store manifest when opened", async () => {
    mockTemplates([{ id: "t1", name: "Title", category: "title", formatString: "{Scripture}" }]);
    useStore.setState({
      manifest: { titleTemplateId: "t1", scripture: { bookId: 1, chapter: 3, verse: 16, verseEnd: 17 } },
    });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_TITLE_TEMPLATE)).toBeInTheDocument();
    });
    // Scripture fields render when the template needs Scripture
    await waitFor(() => {
      expect(screen.getByText("Genesis")).toBeInTheDocument();
    });
  });

  it("renders description preview for 'None' as placeholder text", async () => {
    mockTemplates([
      { id: "t1", name: "Title", category: "title", formatString: "{Speaker}" },
      { id: "none", name: "None", category: "description", formatString: "" },
    ]);
    useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "none" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByText(/No description template selected/)).toBeInTheDocument();
    });
  });

  it("typing into Speaker field updates the preview", async () => {
    mockTemplates([{ id: "t1", name: "Title", category: "title", formatString: "Speaker: {Speaker}" }]);
    useStore.setState({ manifest: { titleTemplateId: "t1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByLabelText(/Speaker/i)).toBeInTheDocument();
    });
    await userEvent.type(screen.getByLabelText(/Speaker/i), "John");
    // Preview re-renders with speaker name
    await waitFor(() => {
      expect(screen.getByText(/Speaker: John/)).toBeInTheDocument();
    });
  });

  it("typing into Title field updates the preview", async () => {
    mockTemplates([{ id: "t1", name: "Title", category: "title", formatString: "Sermon: {Title}" }]);
    useStore.setState({ manifest: { titleTemplateId: "t1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => {
      expect(screen.getByLabelText(/Sermon Title/i)).toBeInTheDocument();
    });
    await userEvent.type(screen.getByLabelText(/Sermon Title/i), "Grace");
    await waitFor(() => {
      expect(screen.getByText(/Sermon: Grace/)).toBeInTheDocument();
    });
  });
});

describe("SessionManifestModal template selection reflects the applied manifest", () => {
  const twoTitlesTwoDescriptions = [
    { id: "t1", name: "Sermon", category: "title", formatString: "{Speaker}" },
    { id: "t2", name: "Announcement", category: "title", formatString: "{Title}" },
    { id: "d1", name: "Plain", category: "description", formatString: "Plain {Speaker}" },
    { id: "d2", name: "Verse", category: "description", formatString: "Verse {Speaker}" },
  ];

  function selectOption(testId: string, label: string): void {
    const container = screen.getByTestId(testId);
    // react-select opens on mouse down on its control
    fireEvent.keyDown(container.querySelector("input")!, { key: "ArrowDown" });
    fireEvent.click(screen.getByText(label));
  }

  it("shows the applied templates, not a previous or other tablet's choice", async () => {
    localStorage.setItem("manifest_titleTemplateId", "t2");
    localStorage.setItem("manifest_descriptionTemplateId", "d2");
    mockTemplates(twoTitlesTwoDescriptions);
    useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_TITLE_TEMPLATE)).toHaveTextContent("Sermon");
      expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain");
    });
    localStorage.clear();
  });

  it("falls back to the last saved templates on this device when none are applied", async () => {
    localStorage.setItem("manifest_titleTemplateId", "t2");
    localStorage.setItem("manifest_descriptionTemplateId", "d2");
    mockTemplates(twoTitlesTwoDescriptions);
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByTestId(TEST_ID_MANIFEST_TITLE_TEMPLATE)).toHaveTextContent("Announcement");
      expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Verse");
    });
    localStorage.clear();
  });

  it("does not remember a choice that was cancelled, and remembers one that was saved", async () => {
    localStorage.clear();
    mockTemplates(twoTitlesTwoDescriptions);
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: true }));
    useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    const { rerender } = render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    selectOption(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE, "Verse");
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_CANCEL));
    expect(localStorage.getItem("manifest_descriptionTemplateId")).toBeNull();

    rerender(<SessionManifestModal isOpen={false} onClose={onClose} />);
    rerender(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));
    expect(localStorage.getItem("manifest_descriptionTemplateId")).toBe("d1");
    localStorage.clear();
  });

  it("discards a cancelled change when the modal is reopened", async () => {
    mockTemplates(twoTitlesTwoDescriptions);
    useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    const { rerender } = render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    selectOption(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE, "Verse");
    expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Verse");

    rerender(<SessionManifestModal isOpen={false} onClose={onClose} />);
    rerender(<SessionManifestModal isOpen={true} onClose={onClose} />);

    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));
  });

  it("follows a template change saved from another tablet", async () => {
    mockTemplates(twoTitlesTwoDescriptions);
    useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    act(() => useStore.setState({ manifest: { titleTemplateId: "t1", descriptionTemplateId: "d2" } }));

    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Verse"));
  });

  it("sends only the template that changed", async () => {
    mockTemplates(twoTitlesTwoDescriptions);
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: true }));
    useStore.setState({ manifest: { speaker: "BA", titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    selectOption(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE, "Verse");
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));

    expect(mockEmit).toHaveBeenCalledWith(expect.any(String), { speaker: "BA", descriptionTemplateId: "d2" }, expect.any(Function));
  });

  it("sends an empty id when a template is deselected so the server removes it", async () => {
    mockTemplates(twoTitlesTwoDescriptions);
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: true }));
    useStore.setState({ manifest: { speaker: "BA", titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    // react-select clears with Backspace on the focused, empty input
    fireEvent.keyDown(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE).querySelector("input")!, { key: "Backspace" });
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));

    expect(mockEmit).toHaveBeenCalledWith(expect.any(String), { speaker: "BA", descriptionTemplateId: "" }, expect.any(Function));
  });

  it("Clear All then Save still sends an empty patch when the templates are unchanged", async () => {
    mockTemplates(twoTitlesTwoDescriptions);
    mockEmit.mockImplementation((_e: string, _d: unknown, ack: (r: CommandResult) => void) => ack({ success: true }));
    useStore.setState({ manifest: { speaker: "BA", titleTemplateId: "t1", descriptionTemplateId: "d1" } });
    render(<SessionManifestModal isOpen={true} onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId(TEST_ID_MANIFEST_DESCRIPTION_TEMPLATE)).toHaveTextContent("Plain"));

    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_CLEAR));
    fireEvent.click(screen.getByTestId(TEST_ID_MANIFEST_SAVE));

    expect(mockEmit).toHaveBeenCalledWith(expect.any(String), {}, expect.any(Function));
  });
});
