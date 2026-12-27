import assert from "node:assert/strict";
import test from "node:test";
import { mountEnvironment } from "./support/strictComponentHarness.js";

test("#578 BookAnalysisStructuredSummary renders truncation warning even when structured rows are empty", async (t) => {
  const { document, components } = await mountEnvironment(
    t,
    "http://localhost/book-analysis",
    [
      'import React from "react";',
      'import { createRoot } from "react-dom/client";',
      'import { act } from "react";',
      'import BookAnalysisStructuredSummary from "@/pages/bookAnalysis/components/BookAnalysisStructuredSummary";',
      'export { React, createRoot, act, BookAnalysisStructuredSummary };',
    ],
  );
  const { React, createRoot, act, BookAnalysisStructuredSummary } = components;
  const container = document.getElementById("root");
  const root = createRoot(container);

  const baseSection = {
    id: "sec-1",
    analysisId: "ana-1",
    sectionKey: "overview",
    title: "作品总览",
    status: "succeeded",
    aiContent: "正文内容",
    editedContent: null,
    structuredData: {},
    evidence: [],
    normalizationWarnings: [],
    sortOrder: 0,
    updatedAt: "2026-12-26T00:00:00.000Z",
    createdAt: "2026-12-26T00:00:00.000Z",
  };

  try {
    // Both rows and warnings empty -> renders nothing.
    await act(async () => {
      root.render(React.createElement(BookAnalysisStructuredSummary, { section: baseSection }));
    });
    assert.equal(container.innerHTML, "");

    // No rows but has normalizationWarnings -> still displays the warning banner.
    await act(async () => {
      root.render(React.createElement(BookAnalysisStructuredSummary, {
        section: {
          ...baseSection,
          normalizationWarnings: ["genreTags"],
        },
      }));
    });
    assert.ok(container.textContent.trim().length > 0);
    assert.equal(container.querySelectorAll(".grid").length, 0);
    assert.ok(container.querySelector(".bg-warning\\/10"));
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});
