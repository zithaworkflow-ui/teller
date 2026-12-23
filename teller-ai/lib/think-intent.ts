const COMPLEX_ACTION_PATTERN =
  /\b(?:analy[sz]e|compare|contrast|evaluate|design|plan|implement|debug|refactor|research|summari[sz]e|explain|create|build|deploy|write|review|optimize|calculate)\b/gi;
const COMPLEXITY_CUE_PATTERN =
  /\b(?:step[- ]by[- ]step|end[- ]to[- ]end|multi[- ]step|trade[- ]offs?|edge cases?|architecture|comprehensive|across multiple)\b/i;

export function shouldAutomaticallyThink(prompt: string) {
  const text = prompt.trim();
  const actionCount = text.match(COMPLEX_ACTION_PATTERN)?.length ?? 0;
  return actionCount >= 4 ||
    (actionCount >= 2 && (text.length >= 600 || COMPLEXITY_CUE_PATTERN.test(text)));
}
