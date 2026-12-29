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
