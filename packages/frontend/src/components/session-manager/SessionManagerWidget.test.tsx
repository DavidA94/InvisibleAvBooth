import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../../test/ionicMocks";
import { render, screen, fireEvent, act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CTS_SESSION_MANAGER_COMMAND } from "@invisible-av-booth/shared";
import type { SessionManagerCommand, SessionManagerResult, SessionManagerState, SessionSummary } from "@invisible-av-booth/shared";
import { SessionManagerWidget } from "./SessionManagerWidget";
import { useStore } from "../../store";
import { INITIAL_OBS_STATE } from "../../store/obsSlice";
import { INITIAL_SESSION_MANAGER_STATE } from "../../store/sessionManagerSlice";
import { logger } from "../../logger";
import {
  TEST_ID_CONFIRMATION_CANCEL_BUTTON,
  TEST_ID_CONFIRMATION_CONFIRM_BUTTON,
  TEST_ID_MODAL_HEADER,
  TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON,
  TEST_ID_SESSION_MANAGER_LOADING,
  TEST_ID_SESSION_MANAGER_LOCK_STATUS,
  TEST_ID_SESSION_MANAGER_NEW_BUTTON,
  TEST_ID_SESSION_MANAGER_ROW,
  TEST_ID_WIDGET_ERROR_OVERLAY,
} from "../../constants/testIds";

// ── Socket mock: each command is answered by `respond`, which tests replace ──

type Respond = (command: SessionManagerCommand) => SessionManagerResult | undefined;
let respond: Respond;
const mockSocket = {
  emit: vi.fn((_event: string, command: SessionManagerCommand, acknowledge: (result: SessionManagerResult) => void) => {
    const result = respond(command);
    if (result) acknowledge(result);
  }),
  on: vi.fn(),
  off: vi.fn(),
};

// ResizeObserver is not in jsdom; WidgetContainer only uses it to collapse its title bar.
vi.mock("../../hooks/useResizeObserver", () => ({
  useResizeObserver: () => 300,
}));

vi.mock("../../providers/SocketProvider", () => ({
  useSocket: () => mockSocket,
}));

function summary(id: string, overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id, speaker: "", title: "", lowerThirdCount: 0, hasData: false, ...overrides };
}

const ANN = summary("a", { speaker: "Ann", title: "Grace", lowerThirdCount: 1, hasData: true });
const BOB = summary("b", { speaker: "Bob", lowerThirdCount: 2, hasData: true });
const EMPTY = summary("e");

function setSessions(sessions: SessionSummary[], selectedId: string, maxSessions = 20): void {
  useStore.setState({ sessionManagerState: { sessions, selectedId, maxSessions } });
}

function rows(): HTMLElement[] {
  return screen.getAllByTestId(TEST_ID_SESSION_MANAGER_ROW);
}

function rowFor(name: string): HTMLElement {
  return rows().find((row) => row.textContent?.includes(name))!;
}

function sentCommands(): SessionManagerCommand[] {
  return mockSocket.emit.mock.calls.filter((call) => call[0] === CTS_SESSION_MANAGER_COMMAND).map((call) => call[1]);
}

function toasts(): string[] {
  return useStore
    .getState()
    .notifications.filter((notification) => notification.level === "toast")
    .map((notification) => notification.message);
}

function newButton(): HTMLElement {
  return screen.getByTestId(TEST_ID_SESSION_MANAGER_NEW_BUTTON);
}

function deleteAllButton(): HTMLElement {
  return screen.getByTestId(TEST_ID_SESSION_MANAGER_DELETE_ALL_BUTTON);
}

beforeEach(() => {
  vi.clearAllMocks();
  respond = (command) => (command.type === "create" ? { success: true, outcome: { kind: "created" } } : undefined);
  useStore.setState({
    socketConnected: true,
    obsState: INITIAL_OBS_STATE,
    platformStates: new Map(),
    notifications: [],
    user: { id: "u1", username: "volunteer", role: "AvVolunteer" },
    sessionManagerState: INITIAL_SESSION_MANAGER_STATE,
  });
  setSessions([ANN, BOB], "b");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── Availability ──────────────────────────────────────────────────────────────

describe("availability", () => {
  it("shows a loading state and sends nothing until the first state arrives", async () => {
    useStore.setState({ sessionManagerState: INITIAL_SESSION_MANAGER_STATE });
    render(<SessionManagerWidget />);
    expect(screen.getByTestId(TEST_ID_SESSION_MANAGER_LOADING)).toHaveTextContent("Loading sessions…");
    await userEvent.click(newButton());
    await userEvent.click(deleteAllButton());
    expect(sentCommands()).toEqual([]);
    expect(newButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("shows the unavailable overlay and sends nothing while disconnected", async () => {
    useStore.setState({ socketConnected: false });
    render(<SessionManagerWidget />);
    expect(screen.getByTestId(TEST_ID_WIDGET_ERROR_OVERLAY)).toHaveTextContent("Not connected");
    fireEvent.click(newButton());
    fireEvent.click(rowFor("Ann"), { detail: 1 });
    expect(sentCommands()).toEqual([]);
  });

  it("lists sessions in a labelled list with the selected one marked", () => {
    render(<SessionManagerWidget />);
    const list = screen.getByRole("list", { name: "Sessions" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(rowFor("Bob")).toHaveAttribute("aria-current", "true");
    expect(rowFor("Ann")).not.toHaveAttribute("aria-current");
  });
});

// ── Load ──────────────────────────────────────────────────────────────────────

describe("load", () => {
  it("tapping another session loads it and toasts 'Loaded <name>'", async () => {
    respond = () => ({ success: true, outcome: { kind: "selected", displayName: "Ann" } });
    render(<SessionManagerWidget />);
    await userEvent.click(rowFor("Ann"));
    expect(sentCommands()).toEqual([{ type: "select", sessionId: "a" }]);
    await waitFor(() => expect(toasts()).toEqual(["Loaded Ann"]));
  });

  it("tapping the selected session does nothing", async () => {
    render(<SessionManagerWidget />);
    await userEvent.click(rowFor("Bob"));
    expect(sentCommands()).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it("'That session no longer exists' when another tablet deleted it", async () => {
    respond = () => ({ success: false, code: "SESSION_NOT_FOUND" });
    render(<SessionManagerWidget />);
    await userEvent.click(rowFor("Ann"));
    await waitFor(() => expect(toasts()).toEqual(["That session no longer exists"]));
  });

  it("a tap on another row while one row's Delete is open only closes it", async () => {
    render(<SessionManagerWidget />);
    const annRow = rowFor("Ann");
    fireEvent.pointerDown(annRow, { clientX: 200, pointerId: 1 });
    fireEvent.pointerMove(annRow, { clientX: 160, pointerId: 1 });
    fireEvent.pointerUp(annRow, { clientX: 160, pointerId: 1 });
    expect(screen.getAllByTestId("swipeable-row")[0]).toHaveAttribute("data-state", "open-left");

    await userEvent.click(rowFor("Bob"));
    expect(sentCommands()).toEqual([]);
    expect(screen.getAllByTestId("swipeable-row")[0]).toHaveAttribute("data-state", "closed");
  });

  it("scrolls the loaded session into view", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(<SessionManagerWidget />);
    scrollIntoView.mockClear();
    act(() => setSessions([ANN, BOB], "a"));
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});

// ── New ───────────────────────────────────────────────────────────────────────

describe("new", () => {
  it("creates a session and toasts", async () => {
    render(<SessionManagerWidget />);
    await userEvent.click(newButton());
    expect(sentCommands()).toEqual([{ type: "create" }]);
    await waitFor(() => expect(toasts()).toEqual(["New session created"]));
  });

  it("looks disabled at the session limit but still sends, and shows the backend's limit message", async () => {
    setSessions([ANN, BOB], "b", 2);
    respond = () => ({ success: false, code: "SESSION_LIMIT_REACHED" });
    render(<SessionManagerWidget />);
    expect(newButton()).toHaveAttribute("aria-disabled", "true");
    expect(newButton()).not.toBeDisabled();
    await userEvent.click(newButton());
    expect(sentCommands()).toEqual([{ type: "create" }]);
    await waitFor(() => expect(toasts()).toEqual(["Session limit reached (2). Delete a session to add another."]));
  });
});

// ── Delete ────────────────────────────────────────────────────────────────────

describe("delete", () => {
  it("deletes a session without data immediately", async () => {
    setSessions([EMPTY, BOB], "b");
    respond = () => ({ success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } });
    render(<SessionManagerWidget />);
    await userEvent.click(screen.getByRole("button", { name: "Delete New Session" }));
    expect(sentCommands()).toEqual([{ type: "delete", sessionId: "e" }]);
    await waitFor(() => expect(toasts()).toEqual(["Session deleted"]));
  });

  it("asks before deleting a session with data, naming it", async () => {
    respond = () => ({ success: true, outcome: { kind: "deleted", wasSelected: false, replacement: "none" } });
    render(<SessionManagerWidget />);
    await userEvent.click(screen.getByRole("button", { name: "Delete Ann" }));
    expect(sentCommands()).toEqual([]);
    expect(screen.getByTestId(TEST_ID_MODAL_HEADER)).toHaveTextContent("Delete Ann?");
    expect(screen.getByText("Its details and lower thirds will be removed.")).toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON)).toHaveTextContent("Delete");

    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(sentCommands()).toEqual([{ type: "delete", sessionId: "a" }]);
  });

  it("cancelling the confirmation sends nothing and returns focus to the row", async () => {
    render(<SessionManagerWidget />);
    await userEvent.click(screen.getByRole("button", { name: "Delete Ann" }));
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CANCEL_BUTTON));
    expect(sentCommands()).toEqual([]);
    expect(rowFor("Ann")).toHaveFocus();
  });

  it("deleting the selected session toasts the neighbor and moves focus to the newly selected row", async () => {
    respond = () => ({ success: true, outcome: { kind: "deleted", wasSelected: true, replacement: "neighbor", displayName: "Ann" } });
    setSessions([ANN, { ...BOB, hasData: false }], "b");
    render(<SessionManagerWidget />);
    await userEvent.click(screen.getByRole("button", { name: "Delete Bob" }));
    await waitFor(() => expect(toasts()).toEqual(["Session deleted. Loaded Ann."]));
    act(() => setSessions([ANN], "a"));
    expect(rowFor("Ann")).toHaveFocus();
  });

  it("'Session already deleted' when another tablet got there first", async () => {
    respond = () => ({ success: false, code: "SESSION_NOT_FOUND" });
    setSessions([EMPTY, BOB], "b");
    render(<SessionManagerWidget />);
    await userEvent.click(screen.getByRole("button", { name: "Delete New Session" }));
    await waitFor(() => expect(toasts()).toEqual(["Session already deleted"]));
  });
});

// ── Delete All ────────────────────────────────────────────────────────────────

describe("delete all", () => {
  it("asks first when any session has data, with the session count in the title", async () => {
    respond = () => ({ success: true, outcome: { kind: "deleted-all" } });
    render(<SessionManagerWidget />);
    await userEvent.click(deleteAllButton());
    expect(screen.getByTestId(TEST_ID_MODAL_HEADER)).toHaveTextContent("Delete all sessions (2)?");
    expect(screen.getByText("All sessions and their lower thirds will be deleted. This cannot be undone.")).toBeInTheDocument();
    expect(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON)).toHaveTextContent("Delete all");
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CONFIRM_BUTTON));
    expect(sentCommands()).toEqual([{ type: "delete-all" }]);
    await waitFor(() => expect(toasts()).toEqual(["All sessions cleared"]));
    expect(deleteAllButton()).toHaveFocus();
  });

  it("sends directly without asking when no session has data, and shows the backend's answer", async () => {
    setSessions([EMPTY], "e");
    respond = () => ({ success: true, outcome: { kind: "nothing-to-clear" } });
    render(<SessionManagerWidget />);
    await userEvent.click(deleteAllButton());
    expect(screen.queryByTestId(TEST_ID_MODAL_HEADER)).not.toBeInTheDocument();
    expect(sentCommands()).toEqual([{ type: "delete-all" }]);
    await waitFor(() => expect(toasts()).toEqual(["Nothing to clear"]));
  });

  it("cancelling returns focus to Delete All", async () => {
    render(<SessionManagerWidget />);
    await userEvent.click(deleteAllButton());
    await userEvent.click(screen.getByTestId(TEST_ID_CONFIRMATION_CANCEL_BUTTON));
    expect(sentCommands()).toEqual([]);
    expect(deleteAllButton()).toHaveFocus();
  });
});

// ── Live lock ─────────────────────────────────────────────────────────────────

describe("live lock", () => {
  it("while streaming: status text, greyed controls that still send, and the backend refusal toast", async () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, streaming: true } });
    respond = () => ({ success: false, code: "LIVESTREAM_ACTIVE" });
    render(<SessionManagerWidget />);

    const status = screen.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS);
    expect(status).toHaveTextContent("Locked while live. Stop the stream to change sessions.");
    for (const button of [newButton(), deleteAllButton()]) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAttribute("data-state", "blocked");
      expect(button).toHaveAttribute("aria-describedby", status.id);
    }

    await userEvent.click(newButton());
    expect(sentCommands()).toEqual([{ type: "create" }]);
    await waitFor(() => expect(toasts()).toEqual(["Creating a session cannot be done while a livestream is in progress"]));
  });

  it("while only recording: the recording wording", () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true } });
    render(<SessionManagerWidget />);
    expect(screen.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).toHaveTextContent("Locked while recording. Stop recording to change sessions.");
  });

  it("a platform that is starting locks the widget before OBS reports streaming", () => {
    useStore.setState({ platformStates: new Map([["youtube", { state: "starting" }]]) });
    render(<SessionManagerWidget />);
    expect(screen.getByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).toHaveTextContent("Locked while live");
  });

  it("only the selected row's Delete looks blocked; other rows keep their normal look", () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, recording: true } });
    render(<SessionManagerWidget />);
    expect(screen.getByRole("button", { name: "Delete Bob" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Delete Ann" })).not.toHaveAttribute("aria-disabled");
    expect(rowFor("Ann")).toHaveAttribute("data-state", "idle");
  });

  it("returns to normal when live ends, without a reload", () => {
    useStore.setState({ obsState: { ...INITIAL_OBS_STATE, streaming: true } });
    render(<SessionManagerWidget />);
    act(() => useStore.setState({ obsState: INITIAL_OBS_STATE }));
    expect(screen.queryByTestId(TEST_ID_SESSION_MANAGER_LOCK_STATUS)).not.toBeInTheDocument();
    expect(newButton()).not.toHaveAttribute("aria-disabled");
    expect(newButton()).not.toHaveAttribute("aria-describedby");
  });

  it("a stale 'not live' store still sends the command; the backend decides", async () => {
    respond = () => ({ success: false, code: "RECORDING_ACTIVE" });
    render(<SessionManagerWidget />);
    await userEvent.click(rowFor("Ann"));
    await waitFor(() => expect(toasts()).toEqual(["Loading a session cannot be done while a recording is in progress"]));
  });
});

// ── Pending, timeouts, failures ───────────────────────────────────────────────

describe("pending and failures", () => {
  it("shows the pressed control as pending and ignores a second command until the answer", async () => {
    let acknowledge: ((result: SessionManagerResult) => void) | undefined;
    mockSocket.emit.mockImplementationOnce((_event: string, _command: SessionManagerCommand, callback: (result: SessionManagerResult) => void) => {
      acknowledge = callback;
    });
    render(<SessionManagerWidget />);
    await userEvent.click(newButton());
    expect(newButton()).toHaveAttribute("data-state", "pending");
    await userEvent.click(deleteAllButton());
    await userEvent.click(rowFor("Ann"));
    expect(sentCommands()).toEqual([{ type: "create" }]);

    await act(async () => acknowledge?.({ success: true, outcome: { kind: "created" } }));
    expect(newButton()).toHaveAttribute("data-state", "idle");
  });

  it("marks the row a load was sent from as pending", async () => {
    mockSocket.emit.mockImplementationOnce(() => undefined);
    render(<SessionManagerWidget />);
    await userEvent.click(rowFor("Ann"));
    expect(rowFor("Ann")).toHaveAttribute("data-state", "pending");
  });

  it("a create with no answer for 5 seconds releases the button and warns it may have applied", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    respond = () => undefined;
    render(<SessionManagerWidget />);
    fireEvent.click(newButton(), { detail: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(toasts()).toEqual(["No response. Check the session list before trying again."]);
    expect(newButton()).toHaveAttribute("data-state", "idle");
  });

  it("logs unexpected failures with the user id, and not expected refusals", async () => {
    const warn = vi.spyOn(logger, "warn");
    respond = (command) => (command.type === "create" ? { success: false, code: "INTERNAL_ERROR" } : { success: false, code: "LIVESTREAM_ACTIVE" });
    render(<SessionManagerWidget />);
    await userEvent.click(newButton());
    await waitFor(() => expect(toasts()).toEqual(["Something went wrong. Try again."]));
    expect(warn).toHaveBeenCalledWith("Session Manager command failed", { userId: "u1", context: { command: "create", code: "INTERNAL_ERROR" } });

    warn.mockClear();
    await userEvent.click(rowFor("Ann"));
    await waitFor(() => expect(toasts()).toHaveLength(2));
    expect(warn).not.toHaveBeenCalledWith("Session Manager command failed", expect.anything());
  });
});

// ── Keyboard ──────────────────────────────────────────────────────────────────

describe("keyboard", () => {
  it("Tab order follows reading order: row, its Delete, next row, its Delete, Delete All, New", async () => {
    render(<SessionManagerWidget />);
    const expected = [
      rowFor("Ann"),
      screen.getByRole("button", { name: "Delete Ann" }),
      rowFor("Bob"),
      screen.getByRole("button", { name: "Delete Bob" }),
      deleteAllButton(),
      newButton(),
    ];
    // Start from the first row (the title bar's status control comes first in the widget).
    act(() => expected[0]!.focus());
    for (const element of expected.slice(1)) {
      await userEvent.tab();
      expect(element).toHaveFocus();
    }
  });
});

it("lists the summary state type correctly (compile-time guard for the fixtures)", () => {
  const state: SessionManagerState = { sessions: [ANN], selectedId: "a", maxSessions: 20 };
  expect(state.sessions).toHaveLength(1);
});
