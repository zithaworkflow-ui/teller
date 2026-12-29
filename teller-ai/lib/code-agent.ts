export const CODE_AGENT_GITHUB_REPOSITORY = {
  owner: "sizwezitha",
  name: "teller",
  baseBranch: "grope-v1",
} as const;

type CodeAgentAction = {
  toolSlug: string;
  arguments: Record<string, unknown>;
};

function collectStrings(
  value: unknown,
  keyMatcher: RegExp,
  values: string[] = [],
  depth = 0,
): string[] {
  if (depth > 12) return values;
  if (Array.isArray(value)) {
    value.forEach((item) => collectStrings(item, keyMatcher, values, depth + 1));
  } else if (typeof value === "object" && value !== null) {
    Object.entries(value).forEach(([key, item]) => {
      if (keyMatcher.test(key) && typeof item === "string") values.push(item);
      collectStrings(item, keyMatcher, values, depth + 1);
    });
  }
  return values;
}

function isFeatureBranch(value: string) {
  return value
    .trim()
    .replace(/^refs\/heads\//i, "")
    .split(":")
    .at(-1)
    ?.startsWith("codefix/") === true;
}

function targetsCodeRepository(arguments_: Record<string, unknown>) {
  const serialized = JSON.stringify(arguments_).toLowerCase();
  if (serialized.includes(`${CODE_AGENT_GITHUB_REPOSITORY.owner}/${CODE_AGENT_GITHUB_REPOSITORY.name}`)) {
    return true;
  }

  const owners = collectStrings(arguments_, /^(?:owner|repo_owner|repository_owner)$/i);
  const repositories = collectStrings(arguments_, /^(?:repo|repository|repository_name)$/i);
  return owners.some((owner) => owner.toLowerCase() === CODE_AGENT_GITHUB_REPOSITORY.owner) &&
    repositories.some((repository) => repository.toLowerCase() === CODE_AGENT_GITHUB_REPOSITORY.name);
}

export function isAllowedCodeAgentAction(action: CodeAgentAction, readOnly: boolean) {
  const toolSlug = action.toolSlug.toUpperCase();
  if (!toolSlug.startsWith("GITHUB_") || !targetsCodeRepository(action.arguments)) return false;
  if (readOnly) {
    return /^GITHUB_(?:GET|LIST|SEARCH|FIND|FETCH|READ|CHECK|HAS)_/.test(toolSlug);
  }

  const baseBranch = CODE_AGENT_GITHUB_REPOSITORY.baseBranch;
  if (/^GITHUB_CREATE_BRANCH$/.test(toolSlug)) {
    const newBranches = collectStrings(
      action.arguments,
      /^(?:branch|branch_name|new_branch|new_branch_name)$/i,
    );
    const sourceBranches = collectStrings(
      action.arguments,
      /^(?:from_branch|source_branch|base_branch)$/i,
    );
    return newBranches.some(isFeatureBranch) &&
      sourceBranches.some((branch) => branch === baseBranch);
  }

  if (/^GITHUB_(?:CREATE_OR_UPDATE|CREATE|UPDATE)_FILE(?:_CONTENTS)?$/.test(toolSlug)) {
    return collectStrings(action.arguments, /^(?:branch|branch_name|ref|ref_name)$/i)
      .some(isFeatureBranch);
  }

  if (/^GITHUB_CREATE(?:_A)?_PULL_REQUEST$/.test(toolSlug)) {
    const heads = collectStrings(action.arguments, /^(?:head|head_branch|head_ref)$/i);
    const bases = collectStrings(action.arguments, /^(?:base|base_branch|base_ref)$/i);
    return heads.some(isFeatureBranch) && bases.some((branch) => branch === baseBranch);
  }

  return false;
}
