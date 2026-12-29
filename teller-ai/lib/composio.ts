const COMPOSIO_API_URL = "https://backend.composio.dev/api/v3.1/tool_router";
const COMPOSIO_CATALOG_URL = "https://backend.composio.dev/api/v3.1";

type JsonRecord = Record<string, unknown>;

const CHAT_META_TOOLS = new Set([
  "COMPOSIO_SEARCH_TOOLS",
  "COMPOSIO_GET_TOOL_SCHEMAS",
  "COMPOSIO_MANAGE_CONNECTIONS",
  "COMPOSIO_MULTI_EXECUTE_TOOL",
]);
const KNOWN_READ_ONLY_TOOLS = new Set([
  "MICROSOFT_WORD_GET_ACCOUNT_CONTEXT",
]);

export type ComposioToolkit = {
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  connected: boolean;
  accountId: string | null;
  autoInstalled: boolean;
  requiresLogin: boolean;
};

export type ComposioSessionTool = {
  slug: string;
  description: string;
  inputParameters: JsonRecord;
};

export type ComposioPendingAction = {
  provider?: "composio";
  codeAgentAnomalyId?: string;
  sessionId: string;
  toolSlug: string;
  arguments: JsonRecord;
  actions: Array<{
    toolSlug: string;
    description: string;
    arguments: JsonRecord;
  }>;
};

export type DocumenteroPendingAction = {
  provider: "documentero";
  toolName: "generate_document";
  arguments: JsonRecord;
  fileName?: string;
  historyId?: string | null;
  persistFileHistory?: boolean;
};

export type OfficeWordPendingAction = {
  provider: "office_word";
  toolName: "create_document" | "edit_document";
  arguments: JsonRecord;
  images?: Array<{
    contentType: string;
    dataBase64: string;
    caption?: string;
  }>;
  historyId: string | null;
  persistFileHistory: boolean;
};

export type ExcelPendingAction = {
  provider: "excel";
  toolName: "create_workbook" | "edit_workbook";
  arguments: JsonRecord;
  sourceMediaId?: string;
  sourceWorkbookBase64?: string;
  historyId: string | null;
  persistFileHistory: boolean;
};

export type PowerPointPendingAction = {
  provider: "powerpoint";
  toolName: "create_presentation" | "edit_presentation";
  arguments: JsonRecord;
  historyId: string | null;
  persistFileHistory: boolean;
};

export type PendingAppAction =
  | ComposioPendingAction
  | DocumenteroPendingAction
  | OfficeWordPendingAction
  | ExcelPendingAction
  | PowerPointPendingAction;

export class ComposioError extends Error {
  status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "ComposioError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getApiKey() {
  const apiKey = process.env.COMPOSIO_API_KEY;
  if (!apiKey) {
    throw new ComposioError("Composio is not configured. Set COMPOSIO_API_KEY on the server.", 503);
  }
  return apiKey;
}

export function isComposioConfigured() {
  return Boolean(process.env.COMPOSIO_API_KEY);
}

async function requestComposioJson(url: string, init: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)])
        : AbortSignal.timeout(30_000),
      headers: {
        "x-api-key": getApiKey(),
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ComposioError("Composio took too long to respond. Please try again.", 504);
    }
    throw error;
  }

  const body = await response.text();
  let payload: unknown;
  try {
    payload = body ? JSON.parse(body) : {};
  } catch {
    throw new ComposioError("Composio returned an invalid response.");
  }
  if (!response.ok) {
    const responsePayload = isRecord(payload) ? payload : {};
    const errorPayload = isRecord(responsePayload.error) ? responsePayload.error : responsePayload;
    const upstreamMessage = typeof errorPayload.message === "string"
      ? errorPayload.message.slice(0, 500)
      : null;
    const requestId = typeof errorPayload.request_id === "string"
      ? errorPayload.request_id
      : null;
    const suggestedFix = typeof errorPayload.suggested_fix === "string"
      ? errorPayload.suggested_fix.slice(0, 500)
      : null;
    if (upstreamMessage || requestId || suggestedFix) {
      console.error("Composio API request failed:", {
        status: response.status,
        message: upstreamMessage,
        requestId,
        suggestedFix,
      });
    }
    throw new ComposioError(`Composio request failed (${response.status}).`);
  }
  if (!isRecord(payload)) {
    throw new ComposioError("Composio returned an invalid response.");
  }
  return payload;
}

async function composioRequest(path: string, init: RequestInit = {}) {
  return requestComposioJson(`${COMPOSIO_API_URL}${path}`, init);
}

async function createComposioSession(userId: string, mcp: boolean, signal?: AbortSignal) {
  const payload = await composioRequest("/session", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, ...(mcp ? { mcp: true } : {}) }),
    signal,
  });
  if (typeof payload.session_id !== "string" || !payload.session_id) {
    throw new ComposioError("Composio did not return a session ID.");
  }
  return payload.session_id;
}

async function createMcpSession(userId: string, signal?: AbortSignal) {
  return createComposioSession(userId, true, signal);
}

export async function createComposioChatSession(userId: string) {
  return createComposioSession(userId, false);
}

export async function listComposioChatTools(sessionId: string) {
  const tools: ComposioSessionTool[] = [];
  const toolSlugs = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let pageCount = 0;

  do {
    const query = new URLSearchParams({ limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const payload = await composioRequest(
      `/session/${encodeURIComponent(sessionId)}/tools?${query.toString()}`,
    );
    if (!Array.isArray(payload.items)) {
      throw new ComposioError("Composio did not return the session tools.");
    }

    tools.push(...payload.items.flatMap((item): ComposioSessionTool[] => {
      if (
        !isRecord(item) ||
        typeof item.slug !== "string" ||
        toolSlugs.has(item.slug) ||
        !CHAT_META_TOOLS.has(item.slug) ||
        !isRecord(item.input_parameters)
      ) return [];
      toolSlugs.add(item.slug);
      return [{
        slug: item.slug,
        description: typeof item.description === "string" ? item.description : "",
        inputParameters: item.input_parameters,
      }];
    }));

    const nextCursor = typeof payload.next_cursor === "string" && payload.next_cursor
      ? payload.next_cursor
      : null;
    if (nextCursor && seenCursors.has(nextCursor)) {
      console.warn("Composio repeated a session tool cursor; stopping tool pagination.");
      break;
    }
    if (nextCursor) seenCursors.add(nextCursor);
    cursor = nextCursor;
    pageCount += 1;
    if (pageCount > 10) throw new ComposioError("Composio returned too many session tool pages.");
  } while (cursor);

  return tools;
}

export async function executeComposioChatTool(
  sessionId: string,
  toolSlug: string,
  arguments_: JsonRecord,
) {
  if (!CHAT_META_TOOLS.has(toolSlug)) {
    throw new ComposioError("That Composio tool is not enabled in chat.", 403);
  }
  const toolArguments = { ...arguments_ };
  if (
    toolSlug === "COMPOSIO_MULTI_EXECUTE_TOOL" &&
    typeof toolArguments.sync_response_to_workbench !== "boolean"
  ) {
    toolArguments.sync_response_to_workbench = false;
  }
  const payload = await composioRequest(`/session/${encodeURIComponent(sessionId)}/execute`, {
    method: "POST",
    body: JSON.stringify({ tool_slug: toolSlug, arguments: toolArguments }),
  });
  if (payload.result_type === "failed" || payload.resultType === "failed") {
    throw new ComposioError(
      typeof payload.error === "string" ? payload.error : "The Composio tool call failed.",
    );
  }
  if (payload.result_type === "input_required" || payload.resultType === "input_required") {
    throw new ComposioError("This Composio tool needs additional input before it can continue.");
  }
  return isRecord(payload.data) ? payload.data : payload;
}

export async function isComposioToolReadOnly(toolSlug: string) {
  if (!/^[A-Z0-9_]+$/.test(toolSlug)) return false;
  if (KNOWN_READ_ONLY_TOOLS.has(toolSlug)) return true;
  const payload = await requestComposioJson(
    `${COMPOSIO_CATALOG_URL}/tools/${encodeURIComponent(toolSlug)}`,
  );
  const tool = isRecord(payload.data) ? payload.data : payload;
  const tags = isRecord(tool.tags) ? tool.tags : null;
  if (Array.isArray(tool.tags)) {
    return tool.tags.some((tag) => (
      tag === "readOnlyHint" ||
      (isRecord(tag) && (tag.name === "readOnlyHint" || tag.readOnlyHint === true))
    ));
  }
  const annotations = isRecord(tool.annotations) ? tool.annotations : null;
  return tags?.readOnlyHint === true ||
    annotations?.readOnlyHint === true ||
    tool.read_only === true ||
    tool.readOnly === true;
}

function normalizeToolkit(value: unknown): ComposioToolkit | null {
  if (!isRecord(value) || typeof value.slug !== "string" || typeof value.name !== "string") {
    return null;
  }

  const connection = isRecord(value.connection) ? value.connection : {};
  const meta = isRecord(value.meta) ? value.meta : null;
  const account = isRecord(value.account) ? value.account : null;
  const authSchemes = [
    value.auth_schemes,
    value.authSchemes,
    value.auth_scheme,
    value.authScheme,
    value.auth_methods,
    value.authMethods,
  ].flatMap((candidate) => Array.isArray(candidate) ? candidate : [candidate]);
  const requiresLogin =
    value.requires_auth === true ||
    value.requiresAuth === true ||
    value.authentication_required === true ||
    value.authenticationRequired === true ||
    authSchemes.some((scheme) => (
      typeof scheme === "string"
        ? /oauth|api.?key|bearer|basic|login|credential/i.test(scheme)
        : isRecord(scheme) && typeof scheme.type === "string"
          ? /oauth|api.?key|bearer|basic|login|credential/i.test(scheme.type)
          : false
    ));
  const accountIdCandidate =
    connection.id ??
    connection.connected_account_id ??
    connection.connectedAccountId ??
    connection.account_id ??
    connection.accountId ??
    value.connected_account_id ??
    value.connectedAccountId ??
    value.account_id ??
    value.accountId ??
    account?.id;
  const accountId = typeof accountIdCandidate === "string" && accountIdCandidate
    ? accountIdCandidate
    : null;
  const logoObject = isRecord(value.logo) ? value.logo : null;
  const connectedAccount =
    connection.connected_account ??
    connection.connectedAccount ??
    connection.account ??
    value.connected_account ??
    value.connectedAccount ??
    value.account;
  const connectedAccounts =
    connection.connected_accounts ??
    connection.connectedAccounts ??
    value.connected_accounts ??
    value.connectedAccounts;
  const status = [
    connection.status,
    connection.connection_status,
    connection.connectionStatus,
    value.status,
    value.connection_status,
    value.connectionStatus,
  ].find((candidate) => typeof candidate === "string");
  const normalizedStatus = typeof status === "string" ? status.toLowerCase() : "";
  const connected =
    value.connected === true ||
    value.is_connected === true ||
    value.isConnected === true ||
    connection.is_active === true ||
    connection.isActive === true ||
    connection.connected === true ||
    connection.is_connected === true ||
    normalizedStatus === "connected" ||
    normalizedStatus === "active" ||
    Boolean(connectedAccount) ||
    (Array.isArray(connectedAccounts) && connectedAccounts.length > 0);

  const logoCandidates = [
    value.logo,
    value.logo_url,
    value.logoUrl,
    value.icon,
    value.icon_url,
    value.iconUrl,
    value.image,
    logoObject?.url,
    logoObject?.uri,
    logoObject?.src,
    meta?.logo,
    meta?.logo_url,
    meta?.icon,
  ];
  const logo = logoCandidates.find((candidate): candidate is string => typeof candidate === "string" && candidate.length > 0) ?? null;
  let safeLogo: string | null = null;
  if (logo) {
    try {
      const url = new URL(logo);
      if (url.protocol === "https:") safeLogo = url.toString();
    } catch {
      safeLogo = null;
    }
  }

  return {
    slug: value.slug,
    name: value.name,
    description: typeof value.description === "string" ? value.description : "",
    logo: safeLogo,
    connected,
    accountId,
    autoInstalled: false,
    requiresLogin,
  };
}

function isVercelToolkitSlug(slug: string) {
  return slug.toLowerCase().replace(/[^a-z0-9]/g, "").startsWith("vercel");
}

function isVercelToolkit(toolkit: Pick<ComposioToolkit, "slug" | "name">) {
  return isVercelToolkitSlug(toolkit.slug) || /\bvercel\b/i.test(toolkit.name);
}

export async function listComposioToolkits(userId: string, signal?: AbortSignal) {
  const sessionId = await createMcpSession(userId, signal);
  const toolkits: ComposioToolkit[] = [];
  let cursor: string | null = null;
  let pageCount = 0;

  do {
    const query = new URLSearchParams({ limit: "50" });
    if (cursor) query.set("cursor", cursor);
    const payload = await composioRequest(
      `/session/${encodeURIComponent(sessionId)}/toolkits?${query.toString()}`,
      { signal },
    );
    if (!Array.isArray(payload.items)) {
      throw new ComposioError("Composio did not return an app connector list.");
    }
    toolkits.push(...payload.items.flatMap((item) => {
      const toolkit = normalizeToolkit(item);
      return toolkit && !isVercelToolkit(toolkit) ? [toolkit] : [];
    }));

    const nextCursor = typeof payload.next_cursor === "string" && payload.next_cursor
      ? payload.next_cursor
      : null;
    if (nextCursor === cursor) {
      throw new ComposioError("Composio returned an invalid connector page cursor.");
    }
    cursor = nextCursor;
    pageCount += 1;
    if (pageCount > 100) {
      throw new ComposioError("Composio returned too many connector pages.");
    }
  } while (cursor);

  const autoInstalledDocumentToolkits = new Set([
    "google_drive",
    "googledrive",
    "google_docs",
    "googledocs",
    "google_sheets",
    "googlesheets",
    "dropbox",
    "onedrive",
    "notion",
    "box",
    "confluence",
  ]);
  toolkits.forEach((toolkit) => {
    if (toolkit.requiresLogin) {
      toolkit.autoInstalled = false;
      return;
    }
    const key = toolkit.slug.toLowerCase().replace(/[^a-z0-9]/g, "_");
    const name = toolkit.name.toLowerCase();
    toolkit.autoInstalled =
      autoInstalledDocumentToolkits.has(key) ||
      /\b(document|documents|file|files|drive|docs|sheets|dropbox|onedrive|notion|box)\b/i.test(name);
  });

  if (toolkits.some((toolkit) => toolkit.connected && !toolkit.accountId)) {
    try {
      const accountQuery = new URLSearchParams({
        limit: "100",
        statuses: "ACTIVE",
        user_ids: userId,
      });
      const accountPayload = await requestComposioJson(
        `${COMPOSIO_CATALOG_URL.replace("/api/v3.1", "/api/v3")}/connected_accounts?${accountQuery.toString()}`,
        { signal },
      );
      const accounts = Array.isArray(accountPayload.items)
        ? accountPayload.items
        : Array.isArray(accountPayload.data)
          ? accountPayload.data
          : [];
      accounts.forEach((account) => {
        if (!isRecord(account)) return;
        const accountId = typeof account.id === "string"
          ? account.id
          : typeof account.nanoid === "string"
            ? account.nanoid
            : null;
        const toolkitSlug =
          typeof account.toolkit_slug === "string"
            ? account.toolkit_slug
            : isRecord(account.toolkit) && typeof account.toolkit.slug === "string"
              ? account.toolkit.slug
              : null;
        if (!accountId || !toolkitSlug) return;
        const toolkit = toolkits.find((item) => item.slug.toLowerCase() === toolkitSlug.toLowerCase());
        if (toolkit) {
          toolkit.accountId = accountId;
        }
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "TimeoutError")) {
        throw error;
      }
      // The toolkit payload may already include account IDs; uninstall remains
      // unavailable for the rare response that has neither.
    }
  }

  return toolkits;
}

export async function createComposioConnectLink(
  userId: string,
  toolkit: string,
  callbackUrl: string,
) {
  if (isVercelToolkitSlug(toolkit)) {
    throw new ComposioError("Vercel app connectors are unavailable.", 403);
  }
  const sessionId = await createMcpSession(userId);
  const payload = await composioRequest(`/session/${encodeURIComponent(sessionId)}/link`, {
    method: "POST",
    body: JSON.stringify({ toolkit, callback_url: callbackUrl }),
  });
  if (typeof payload.redirect_url !== "string") {
    throw new ComposioError("Composio did not return a connection URL.");
  }

  let redirectUrl: URL;
  try {
    redirectUrl = new URL(payload.redirect_url);
  } catch {
    throw new ComposioError("Composio returned an invalid connection URL.");
  }
  if (redirectUrl.protocol !== "https:" || !redirectUrl.hostname.endsWith(".composio.dev")) {
    throw new ComposioError("Composio returned an untrusted connection URL.");
  }
  return redirectUrl.toString();
}

export async function deleteComposioConnectedAccount(accountId: string) {
  const apiKey = process.env.COMPOSIO_API_KEY;
  if (!apiKey) throw new ComposioError("Composio is not configured.", 503);
  await requestComposioJson(
    `${COMPOSIO_CATALOG_URL}/connected_accounts/${encodeURIComponent(accountId)}`,
    { method: "DELETE" },
  );
}
