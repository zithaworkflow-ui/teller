export type CodeIntent = "PROJECT_ZIP" | "CODE_HELP";

export function inferCodeIntentHeuristic(prompt: string): CodeIntent {
  const text = prompt.trim();
  const projectAction = /\b(?:build|create|generate|make|scaffold|package|bundle|zip|export|download|turn|convert)\b/i;
  const projectTarget = /\b(?:project|app|application|website|web\s+app|site|repository|repo|html(?:\s+page)?|web\s+page|browser\s+game|game|source\s+code|codebase)\b/i;

  return projectAction.test(text) && projectTarget.test(text)
    ? "PROJECT_ZIP"
    : "CODE_HELP";
}