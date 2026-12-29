const QUESTION_START =
  /^(?:what|why|when|where|who|whom|whose|which|how|can|could|would|should|do|does|did|is|are|am|was|were|will|shall|have|has|had)\b/i;
const ANSWER_CHOICES_BLOCK = /<answer_choices>\s*([\s\S]*?)\s*<\/answer_choices>/gi;

export function extractAnswerChoices(content: string) {
  const choices = Array.from(content.matchAll(ANSWER_CHOICES_BLOCK))
    .flatMap((match) => (match[1] || "").split(/\r?\n/))
    .map((line) => line.replace(/^\s*(?:[-*]\s*|\d+[.)]\s*)/, "").trim())
    .filter((choice) => (
      choice.length > 0 &&
      choice.length <= 180 &&
      !choice.includes("?") &&
      !QUESTION_START.test(choice)
    ));

  return {
    reply: content.replace(ANSWER_CHOICES_BLOCK, "").replace(/<\/?answer_choices>/gi, "").trim(),
    choices: Array.from(new Set(choices)).slice(0, 3),
  };
}
