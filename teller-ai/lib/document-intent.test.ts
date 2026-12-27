import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getDocumentAttachmentFormat,
  requestsFilesForDocx,
  requestsFilesForPptx,
  requestsFilesForXlsx,
  requestsFileAttachmentsInDocument,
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

describe("document file attachment intent", () => {
  it("recognizes file and annex attachment requests", () => {
    assert.equal(
      requestsFileAttachmentsInDocument("Attach the reference.pdf as an annex to my Word report."),
      true,
    );
    assert.equal(
      requestsFileAttachmentsInDocument("Add the source data to the Markdown document."),
      true,
    );
  });

  it("classifies supported attachment formats", () => {
    assert.equal(getDocumentAttachmentFormat("/tmp/chart.png"), "image");
    assert.equal(getDocumentAttachmentFormat("annex.pdf"), "file");
    assert.equal(getDocumentAttachmentFormat("notes.bin"), "other");
  });

  it("recognizes DOCX-specific chart and reference attachments", () => {
    assert.equal(requestsFilesForDocx("Insert the chart.png into this Word document."), true);
    assert.equal(requestsFilesForDocx("Attach the PDF as an annex to the DOCX."), true);
    assert.equal(requestsFilesForDocx("Create a Markdown report."), false);
  });

  it("recognizes PPTX and XLSX file attachment requests", () => {
    assert.equal(requestsFilesForPptx("Embed the chart.png in this PowerPoint."), true);
    assert.equal(requestsFilesForPptx("Attach the reference PDF to the slide deck."), true);
    assert.equal(requestsFilesForXlsx("Insert the chart.png into this Excel workbook."), true);
    assert.equal(requestsFilesForXlsx("Attach the PDF as a workbook annex."), true);
  });
});
