import { describe, it, expect } from "vitest";
import { formatLocalDate, formatScripture, formatStepReference, interpolateStreamTitle } from "./interpolation";

describe("formatScripture", () => {
  it("formats a single verse", () => {
    expect(formatScripture({ bookId: 43, chapter: 3, verse: 16 })).toBe("John 3:16");
  });

  it("formats a verse range", () => {
    expect(formatScripture({ bookId: 43, chapter: 3, verse: 16, verseEnd: 17 })).toBe("John 3:16-17");
  });

  it("uses Roman numeral prefix for numbered books", () => {
    expect(formatScripture({ bookId: 62, chapter: 1, verse: 1 })).toBe("I John 1:1");
  });

  it("falls back to 'Book N' for unknown bookId", () => {
    expect(formatScripture({ bookId: 999, chapter: 1, verse: 1 })).toBe("Book 999 1:1");
  });

  it("formats verse 0 with no verseEnd as chapter only", () => {
    expect(formatScripture({ bookId: 19, chapter: 23, verse: 0 })).toBe("Psalms 23");
  });

  it("formats verse 0 with verseEnd as range starting at 1", () => {
    expect(formatScripture({ bookId: 19, chapter: 3, verse: 0, verseEnd: 2 })).toBe("Psalms 3:1-2");
  });

  it("formats verse 0 with verseEnd 1 as single verse (not 1-1)", () => {
    expect(formatScripture({ bookId: 19, chapter: 3, verse: 0, verseEnd: 1 })).toBe("Psalms 3:1");
  });
});

describe("interpolateStreamTitle", () => {
  it("uses default template when none provided", () => {
    const result = interpolateStreamTitle({ speaker: "John", title: "Grace" });
    expect(result).toContain("John");
    expect(result).toContain("Grace");
  });

  it("shows placeholders for missing fields", () => {
    const result = interpolateStreamTitle({});
    expect(result).toContain("[No Speaker]");
    expect(result).toContain("[No Title]");
  });

  it("interpolates scripture when present", () => {
    const result = interpolateStreamTitle({ speaker: "John", title: "Grace", scripture: { bookId: 43, chapter: 3, verse: 16 } }, "{Speaker} – {Scripture}");
    expect(result).toBe("John – John 3:16");
  });

  it("shows [No Scripture] when scripture is absent", () => {
    const result = interpolateStreamTitle({ speaker: "John" }, "{Speaker} – {Scripture}");
    expect(result).toBe("John – [No Scripture]");
  });

  it("interpolates {Date} with today's ISO date", () => {
    const today = formatLocalDate();
    const result = interpolateStreamTitle({}, "{Date}");
    expect(result).toBe(today);
  });

  it("uses provided template", () => {
    const result = interpolateStreamTitle({ speaker: "Jane", title: "Hope" }, "{Title} by {Speaker}");
    expect(result).toBe("Hope by Jane");
  });

  it("falls back to default template when template is empty string", () => {
    const result = interpolateStreamTitle({ speaker: "Jane", title: "Hope" }, "");
    expect(result).toContain("Jane");
    expect(result).toContain("Hope");
  });

  it("replaces multiple occurrences of the same token", () => {
    const result = interpolateStreamTitle({ speaker: "Jane" }, "{Speaker} and {Speaker}");
    expect(result).toBe("Jane and Jane");
  });
});

describe("formatLocalDate", () => {
  it("uses the local calendar day, not the UTC day", () => {
    // Constructed from local components, so the local day is 2025-03-09 whatever the host time zone is.
    // In a US zone this instant is already the 10th in UTC, which is the bug this guards against.
    expect(formatLocalDate(new Date(2025, 2, 9, 23, 30))).toBe("2025-03-09");
  });

  it("zero-pads month and day", () => {
    expect(formatLocalDate(new Date(2025, 0, 5, 12, 0))).toBe("2025-01-05");
  });
});

describe("formatStepReference", () => {
  it.each`
    reference                                            | expected
    ${{ bookId: 43, chapter: 3, verse: 15 }}             | ${"John 3:15"}
    ${{ bookId: 43, chapter: 3, verse: 1, verseEnd: 2 }} | ${"John 3:1-2"}
    ${{ bookId: 43, chapter: 3, verse: 4, verseEnd: 4 }} | ${"John 3:4"}
    ${{ bookId: 19, chapter: 3, verse: 0 }}              | ${"Psalms 3 (title)"}
    ${{ bookId: 19, chapter: 3, verse: 0, verseEnd: 2 }} | ${"Psalms 3:0-2"}
  `("formats $reference as $expected", ({ reference, expected }) => {
    expect(formatStepReference(reference)).toBe(expected);
  });
});
