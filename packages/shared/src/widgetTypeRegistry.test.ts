import { describe, it, expect } from "vitest";
import { WIDGET_TYPE_REGISTRY, WIDGET_TYPE_IDS } from "./widgetTypeRegistry";

describe("WIDGET_TYPE_REGISTRY", () => {
  it.each(Object.entries(WIDGET_TYPE_REGISTRY))("%s has a valid size definition", (_id, definition) => {
    expect(definition.displayName.length).toBeGreaterThan(0);
    expect(definition.minColSpan).toBeGreaterThanOrEqual(1);
    expect(definition.minRowSpan).toBeGreaterThanOrEqual(1);
    if (definition.maxColSpan !== null) expect(definition.maxColSpan).toBeGreaterThanOrEqual(definition.minColSpan);
    if (definition.maxRowSpan !== null) expect(definition.maxRowSpan).toBeGreaterThanOrEqual(definition.minRowSpan);
  });

  it("every widget fits the narrowest (3-column) grid, because the editor adds a widget to all four grids", () => {
    for (const definition of Object.values(WIDGET_TYPE_REGISTRY)) {
      expect(definition.minColSpan).toBeLessThanOrEqual(3);
    }
  });

  it("registers the Session Manager at 2×3 minimum with no maximum", () => {
    expect(WIDGET_TYPE_REGISTRY["session-manager"]).toEqual({
      displayName: "Session Manager",
      minColSpan: 2,
      maxColSpan: null,
      minRowSpan: 3,
      maxRowSpan: null,
    });
  });

  it("lists every registered id in WIDGET_TYPE_IDS", () => {
    expect(WIDGET_TYPE_IDS).toEqual(Object.keys(WIDGET_TYPE_REGISTRY));
    expect(WIDGET_TYPE_IDS).toContain("session-manager");
  });
});
