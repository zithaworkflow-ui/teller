export function cleanTitleText(value: string, maxLength = 60) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\r\n]+/g, " ")
    .replace(/^[\s*"'\u2013\u2014\-:]+|[\s*"'\u2013\u2014\-:.!?]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, maxLength)
    .trim();
}

export function createFallbackTitle(messages: string[], maxLength = 60) {
  const text = cleanTitleText(
    messages
      .slice(0, 2)
      .join(" ")
      .replace(/^\s*(?:please\s+|can you\s+|could you\s+|would you\s+|i want to\s+|i need to\s+)/i, ""),
    maxLength,
  );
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
  return words
    .map((word, index) => {
      const lower = word.toLocaleLowerCase();
      if (index > 0 && minorWords.has(lower)) return lower;
      return lower.replace(/(^|[-'])\p{L}/gu, (match) => match.toLocaleUpperCase());
    })
    .join(" ")
    .slice(0, maxLength)
    .trim();
}

