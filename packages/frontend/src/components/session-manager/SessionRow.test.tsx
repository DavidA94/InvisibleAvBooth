import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SessionSummary } from "@invisible-av-booth/shared";
import { SessionRow } from "./SessionRow";
import { TEST_ID_SESSION_MANAGER_DELETE_BUTTON, TEST_ID_SESSION_MANAGER_ROW } from "../../constants/testIds";

function summary(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return { id: "s1", speaker: "Ann", title: "Grace", lowerThirdCount: 2, hasData: true, ...overrides };
}

function renderRow(props: Partial<Parameters<typeof SessionRow>[0]> = {}): { onSelect: ReturnType<typeof vi.fn>; onDelete: ReturnType<typeof vi.fn> } {
  const onSelect = vi.fn();
  const onDelete = vi.fn();
  render(
    <ul>
      <SessionRow
        summary={summary()}
        isSelected={false}
        isDeleteBlocked={false}
        isPending={false}
        forceClose={false}
        onSelect={onSelect}
        onDelete={onDelete}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        registerButton={vi.fn()}
        {...props}
      />
    </ul>,
  );
  return { onSelect, onDelete };
}

function rowButton(): HTMLElement {
  return screen.getByTestId(TEST_ID_SESSION_MANAGER_ROW);
}

describe("SessionRow", () => {
  describe("content", () => {
    it("shows the speaker, the title and the lower-third count", () => {
      renderRow();
      expect(screen.getByText("Ann")).toBeInTheDocument();
      expect(screen.getByText("Grace")).toBeInTheDocument();
      expect(screen.getByText("2 lower thirds")).toBeInTheDocument();
    });

    it("shows New Session when there is no speaker and omits the empty title line", () => {
      renderRow({ summary: summary({ speaker: "", title: "", lowerThirdCount: 0 }) });
      expect(screen.getByText("New Session")).toBeInTheDocument();
      expect(rowButton().querySelector(".sm-row-title")).toBeNull();
      expect(screen.getByText("0 lower thirds")).toBeInTheDocument();
    });

    it("uses the singular for one lower third", () => {
      renderRow({ summary: summary({ lowerThirdCount: 1 }) });
      expect(screen.getByText("1 lower third")).toBeInTheDocument();
    });

    it("is a list item containing a real button", () => {
      renderRow();
      expect(screen.getByRole("listitem")).toContainElement(rowButton());
      expect(rowButton().tagName).toBe("BUTTON");
    });
  });

  describe("selection", () => {
    it("marks the selected row with aria-current, data-state and a check icon, and says so in its name", () => {
      renderRow({ isSelected: true });
      expect(rowButton()).toHaveAttribute("aria-current", "true");
      expect(rowButton()).toHaveAttribute("data-state", "selected");
      expect(rowButton()).toHaveClass("sm-row--selected");
      expect(rowButton().querySelector(".sm-row-check ion-icon")).not.toBeNull();
      expect(rowButton()).toHaveAccessibleName("Ann, Grace, 2 lower thirds, selected");
    });

    it("leaves other rows unmarked", () => {
      renderRow();
      expect(rowButton()).not.toHaveAttribute("aria-current");
      expect(rowButton()).toHaveAttribute("data-state", "idle");
      expect(rowButton().querySelector(".sm-row-check ion-icon")).toBeNull();
      expect(rowButton()).toHaveAccessibleName("Ann, Grace, 2 lower thirds");
    });

    it("shows a pending state", () => {
      renderRow({ isPending: true });
      expect(rowButton()).toHaveAttribute("data-state", "pending");
    });
  });

  describe("interaction", () => {
    it("a tap selects the session", async () => {
      const { onSelect } = renderRow();
      await userEvent.click(rowButton());
      expect(onSelect).toHaveBeenCalledWith(summary());
    });

    it("Enter on the focused row selects the session", async () => {
      const { onSelect } = renderRow();
      act(() => rowButton().focus());
      await userEvent.keyboard("{Enter}");
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("a swipe does not select the session", () => {
      const { onSelect } = renderRow();
      fireEvent.pointerDown(rowButton(), { clientX: 200, pointerId: 1 });
      fireEvent.pointerMove(rowButton(), { clientX: 170, pointerId: 1 });
      fireEvent.pointerUp(rowButton(), { clientX: 170, pointerId: 1 });
      fireEvent.click(rowButton(), { detail: 1 });
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("a tap while the Delete action is open only closes it", () => {
      const { onSelect } = renderRow();
      fireEvent.pointerDown(rowButton(), { clientX: 200, pointerId: 1 });
      fireEvent.pointerMove(rowButton(), { clientX: 170, pointerId: 1 });
      fireEvent.pointerUp(rowButton(), { clientX: 170, pointerId: 1 });
      fireEvent.pointerDown(rowButton(), { clientX: 200, pointerId: 1 });
      fireEvent.pointerUp(rowButton(), { clientX: 200, pointerId: 1 });
      fireEvent.click(rowButton(), { detail: 1 });
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("Delete names the session and reports which session to delete", async () => {
      const { onDelete } = renderRow();
      const deleteButton = screen.getByRole("button", { name: "Delete Ann" });
      expect(deleteButton).toHaveTextContent("Delete");
      await userEvent.click(deleteButton);
      expect(onDelete).toHaveBeenCalledWith(summary());
    });

    it("a blocked Delete looks disabled but still fires, so the widget can explain why", async () => {
      const { onDelete } = renderRow({ isDeleteBlocked: true });
      const deleteButton = screen.getByTestId(TEST_ID_SESSION_MANAGER_DELETE_BUTTON);
      expect(deleteButton).toHaveAttribute("aria-disabled", "true");
      expect(deleteButton).toHaveAttribute("data-state", "blocked");
      expect(deleteButton).not.toBeDisabled();
      await userEvent.click(deleteButton);
      expect(onDelete).toHaveBeenCalledTimes(1);
    });

    it("Tab goes from the row to its Delete action, which reveals it", async () => {
      renderRow();
      await userEvent.tab();
      expect(rowButton()).toHaveFocus();
      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Delete Ann" })).toHaveFocus();
      expect(screen.getByTestId("swipeable-row")).toHaveAttribute("data-state", "open-left");
    });

    it("registers its button so the widget can move focus to it", () => {
      const registerButton = vi.fn();
      renderRow({ registerButton });
      expect(registerButton).toHaveBeenCalledWith("s1", rowButton());
    });
  });
});
