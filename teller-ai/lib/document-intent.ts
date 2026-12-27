const DOCUMENT_ACTION =
  /\b(?:create|generate|make|build|prepare|draft|write|save|export|convert|download|edit|format|modify|revise|update|add|insert|attach|delete|remove|reorder)\b/i;
const DOCUMENT_ARTIFACT =
  /\b(?:docx|pdf|xlsx|pptx?|pptm|ppsx?|ppsm|potx?|potm|power\s*points?|excel|workbooks?|worksheets?|(?:microsoft|office)\s+word|ms\s*word|msword|word\s+(?:document|file)|(?:to|into|in)\s+word|documents?|files?|reports?|resumes?|cv|business\s+plans?|proposals?|contracts?|invoices?|letters?|presentations?|slide\s+decks?|slides?|spreadsheets?|templates?)\b/i;

export function inferDocumentIntent(prompt: string) {
  const text = prompt.trim();
  return Boolean(text && DOCUMENT_ACTION.test(text) && DOCUMENT_ARTIFACT.test(text));
}

export function requestsImagesInDocument(prompt: string) {
  return /\b(?:with|include|includes|including|insert|embed|add|attach|use|using|incorporate|containing|featuring)\b[\s\S]{0,80}\b(?:images?|pictures?|photos?|illustrations?|visuals?)\b/i.test(prompt) ||
    /\b(?:images?|pictures?|photos?|illustrations?|visuals?)\b[\s\S]{0,80}\b(?:in|inside|into|within|to)\b[\s\S]{0,80}\b(?:documents?|reports?|proposals?|brochures?|presentations?|(?:microsoft|office)\s+word|ms\s*word|msword)\b/i.test(prompt);
}

export function requestsFileAttachmentsInDocument(prompt: string) {
  return /\b(?:attach|embed|insert|include|add|append|annex)\b[\s\S]{0,100}\b(?:file|files|document|attachment|annex|reference|enclosure|media|image|picture|photo)\b/i.test(prompt) &&
    /\b(?:docx|pdf|markdown|md|word|report|proposal|document)\b/i.test(prompt);
}

export function requestsFilesForDocx(prompt: string) {
  return /\b(?:docx|microsoft word|ms word|word document)\b/i.test(prompt) &&
    /\b(?:attach|embed|insert|include|add|append|annex|chart|screenshot|pdf|reference file)\b/i.test(prompt);
}

export function requestsFilesForPptx(prompt: string) {
  return /\b(?:pptx|powerpoint|presentation|slide deck)\b/i.test(prompt) &&
    /\b(?:attach|embed|insert|include|add|append|annex|chart|screenshot|pdf|reference file)\b/i.test(prompt);
}

export function requestsFilesForXlsx(prompt: string) {
  return /\b(?:xlsx|excel|spreadsheet|workbook)\b/i.test(prompt) &&
    /\b(?:attach|embed|insert|include|add|append|annex|chart|screenshot|pdf|reference file)\b/i.test(prompt);
}

export function getDocumentAttachmentFormat(filename: string) {
  const extension = filename.trim().toLowerCase().match(/\.([^.]+)$/)?.[1] || "";
  if (["jpg", "jpeg", "png", "webp", "gif", "bmp", "svg"].includes(extension)) {
    return "image";
  }
  if (["doc", "docx", "pdf", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "zip"].includes(extension)) {
    return "file";
  }
  return "other";
}

export function requestsResearchedImagesInDocument(prompt: string) {
  const image = /\b(?:images?|pictures?|photos?|illustrations?|visuals?)\b/i;
  const researchSource = /\b(?:research(?:ed)?|search(?:ed)?|find|look\s+up|browse|web|online|internet)\b/i;
  return requestsImagesInDocument(prompt) &&
    (
      researchSource.test(prompt) &&
      (
        /\b(?:research(?:ed)?|search(?:ed)?|find|look\s+up|browse|web|online|internet)\b[\s\S]{0,80}\b(?:images?|pictures?|photos?|illustrations?|visuals?)\b/i.test(prompt) ||
        /\b(?:images?|pictures?|photos?|illustrations?|visuals?)\b[\s\S]{0,80}\b(?:from|via|using|through)\b[\s\S]{0,40}\b(?:research|search|web|online|internet)\b/i.test(prompt)
      ) &&
      image.test(prompt)
    );
}

export function stripMarkdownImageMarkup(content: string) {
  return content
    .replace(/!\[([^\]]*)\]\((?:\\.|[^)])*\)/g, "$1")
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, "")
    .trim();
}
