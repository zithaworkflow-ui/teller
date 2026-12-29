import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  requestsImagesInDocument,
  requestsResearchedImagesInDocument,
  stripMarkdownImageMarkup,
} from "./document-intent";

describe("document image intent", () => {
  it("recognizes researched images requested for a document", () => {
    assert.equal(requestsImagesInDocument("Insert a researched image into the report."), true);
    assert.equal(requestsResearchedImagesInDocument("Insert a researched image into the report."), true);
    assert.equal(requestsResearchedImagesInDocument("Add an image from the web to my Word document."), true);
  });

  it("does not treat an uploaded image as a researched image", () => {
    assert.equal(requestsImagesInDocument("Use my uploaded photo in the document."), true);
    assert.equal(requestsResearchedImagesInDocument("Use my uploaded photo in the document."), false);
  });

  it("removes Markdown image placeholders from document text", () => {
    assert.equal(
      stripMarkdownImageMarkup("Image: ![][file.jpe] and ![chart](chart.jpg)"),
      "Image:  and chart",
    );
  });
});
