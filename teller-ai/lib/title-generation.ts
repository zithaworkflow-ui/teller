export function cleanTitleText(value: string, maxLength = 60) {
  const cleaned = value
    .replace(/<[^>]*>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/^\s*(?:title|conversation title|chat title)\s*[:\-]\s*/i, "")
    .replace(/^[\s*_"'\u2013\u2014\-:]+|[\s*_"'\u2013\u2014\-:.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  if (cleaned.length <= maxLength) return cleaned;

  const shortened = cleaned.slice(0, maxLength).trim();
  const boundary = shortened.lastIndexOf(" ");
  return (boundary >= 20 ? shortened.slice(0, boundary) : shortened).replace(/[^\p{L}\p{N}-]$/u, "").trim();
}

export function createTitleIntent(value: string, maxLength = 60) {
  const text = cleanTitleText(value);
  if (!text) return "";

  const intent = text
    .replace(/^\s*(?:please|kindly|hey)\b[\s,!:-]*(?:can|could|would|will)\b\s*/i, "")
    .replace(/^\s*(?:please|kindly)\s+/i, "")
    .replace(/^\s*(?:can|could|would|will)\s+(?:you\s+)?(?:please\s+)?/i, "")
    .replace(/^\s*(?:i want(?: you)? to|i need(?: you)? to|i(?:'d| would) like(?: you)? to|help me(?: to)?|tell me(?: how(?: to)?| about)?|show me(?: how(?: to)?|)?)\s+/i, "")
    .replace(/^\s*(?:what is|what are|what does|who is|when is|where is)\s+(?:the\s+)?/i, "")
    .replace(/^\s*please\b[\s,:-]*$/i, "")
    .replace(/^[\s*_"'\u2013\u2014\-:]+|[\s*_"'\u2013\u2014\-:.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return intent ? cleanTitleText(intent, maxLength) : "";
}

export function createFallbackTitle(messages: string[], maxLength = 60) {
  const text = createTitleIntent(messages.slice(0, 2).join(" "), maxLength);
  if (!text) return "New Chat";

  const words = text
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 6);

  if (!words.length) return "New Chat";

  const minorWords = new Set(["a", "an", "and", "at", "but", "for", "in", "of", "on", "or", "the", "to", "with"]);
  const title = words
    .map((word, index) => {
      const lower = word.toLocaleLowerCase();
      if (index > 0 && minorWords.has(lower)) return lower;
      return lower.replace(/(^|[-'])\p{L}/gu, (match) => match.toLocaleUpperCase());
    })
    .join(" ");
  return cleanTitleText(title, maxLength);
}

const META_TITLE_PATTERN =
  /^(?:title(?:\s+generation)?|conversation(?:\s+title)?|chat(?:\s+title)?|here(?:['’]s|\s+is)\s+(?:a\s+)?(?:title|conversation)|i(?:['’]d)?\s+(?:title|suggest)|generated?\s+title)\b/i;

export function isValidConversationTitle(value: string) {
  const title = cleanTitleText(value);
  if (!title || title.length > 60) return false;
  if (/^sorry\b/i.test(title) || /^i can(?:not|'t)\b/i.test(title)) return false;
  if (META_TITLE_PATTERN.test(title)) return false;
  if (/\b(?:title generation instruction|title generation prompt)\b/i.test(title)) return false;
  return true;
}

export function normalizeConversationTitle(value: unknown) {
  if (typeof value !== "string") return "";
  const title = cleanTitleText(value.split(/\r?\n/)[0]);
  return isValidConversationTitle(title) ? title : "";
}

