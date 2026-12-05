const DOCUMENT_ACTION =
  /\b(?:create|generate|make|build|prepare|draft|write|save|export|convert|download|edit|format|modify|revise|update)\b/i;
const DOCUMENT_ARTIFACT =
  /\b(?:docx|pdf|xlsx|pptx|excel|workbooks?|worksheets?|word\s+(?:document|file)|documents?|files?|reports?|resumes?|cv|business\s+plans?|proposals?|contracts?|invoices?|letters?|presentations?|slide\s+decks?|slides?|spreadsheets?|templates?)\b/i;

export function inferDocumentIntent(prompt: string) {
  const text = prompt.trim();
  return Boolean(text && DOCUMENT_ACTION.test(text) && DOCUMENT_ARTIFACT.test(text));
}
