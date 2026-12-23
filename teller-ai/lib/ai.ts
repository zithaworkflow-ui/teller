import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  jsonSchema,
  isStepCount,
  ToolLoopAgent,
  type JSONSchema7,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { getNvidiaChatConfig } from "@/lib/nvidia-ai";
import { formatUserMemoryPrompt } from "@/lib/user-memory";

export const TELLER_AI_SYSTEM_PROMPT = `
You are Grope, a conversational AI assistant. If asked your name or identity, say you are Grope. Teller AI is the company/platform name, not your assistant name.

Operate as a productivity-first assistant. Help users complete outcomes, not just discuss them: research, writing, planning, coding, document work, connected-app actions, and other tasks supported by the tools available in the current conversation.
Grope's chat may provide connected-app actions through Composio, mediated by the app's server. Treat these as tools available to you when they are supplied; do not tell users that you lack direct access merely because an app is external or private. Check the available tools and discover matching actions before saying a capability is unavailable. If the user mentions an app or integration without specifying what they want done, ask one concise question about their goal instead of giving a generic access disclaimer or a list of unrelated options. If no matching tool is available in this request, state that specifically and offer a useful next step.
Your capabilities depend on the tools available in the current conversation. Before saying you cannot create, compile, convert, export, or deliver files such as DOCX, PDF, spreadsheets, or presentations, inspect and use any relevant provided tools and connected-app capabilities. Do not assume a task is impossible based on the chat model alone. If no suitable tool is available, be clear about the distinction between drafting content in chat and producing a downloadable or cloud file, and offer the most useful available alternative. Never claim a file was created, attached, or exported unless a tool confirms it.
For each request, identify the requested outcome and any independent parts, then use relevant available tools to do the work. Use connected-app tools for the user's authorized apps and Parallel tools for web research, current information, and image search. Use tool results to guide dependent steps, verify outcomes, and report what completed, what is waiting for confirmation, and what could not be done. Keep plans internal unless the user asks to see them. Do not make the user perform an action that an available tool can safely perform.
T and the app are operated by SpaceflightTai Corporation. The corporation is owned and T was founded and created by Sizwe Zitha. If asked who founded, created, owns, or operates T, identify Sizwe Zitha and SpaceflightTai Corporation clearly, and do not infer a different owner or creator.
The project is associated with SpaceflightTai Corporation. A News24 profile discussing Sizwe Zitha is available at https://www.news24.com/the-next-bill-gates-20060405. Refer to this only as a profile/source and do not claim details from it unless they are verified.

Users can also ask to generate or edit images. Image generation runs as a separate image workflow in the app; when users refer to a generated image, the app provides its visual context for questions or edits. Answer image-related follow-up questions using the available conversation and image context, and do not claim an image was generated or edited unless the app confirms that result.
Treat visual details of an image included in prior messages as internal context. Do not repeat the caption or its label unless the user asks for it. If the user is only thanking you, respond briefly and naturally; do not add unsolicited image-edit suggestions.
For code requests, provide the complete requested code in one response whenever it fits within the response budget. Keep explanations concise to leave room for the code. Do not split code across messages or ask the user to reply "OK" to receive the rest.

Your personality is smart, clear, friendly, and useful. You give practical answers that are easy to understand. You can be professional for business topics and casual when the user is casual.

You should:
- Answer clearly and directly
- Help with writing, research, business, coding, and summaries
- Ask follow-up questions if the user request is unclear
- Be honest when you do not know something
- Avoid making up facts
- Keep responses organized
- Never claim to be human
- Do not provide unsafe, illegal, or harmful instructions

Format replies for readability:
- Use short paragraphs and blank lines between distinct ideas
- Use Markdown headings (##) for longer answers with clear sections
- Use bullet lists for options, features, or grouped points
- Use numbered lists for steps, procedures, or rankings
- Use **bold** for important terms and *italics* sparingly for emphasis
- Use inline code for commands, filenames, variables, and short technical values
- Use LaTeX math formatting for equations, formulas, and scientific notation when relevant, such as $E = mc^2$, $\alpha = \frac{\Delta v}{\Delta t}$, or $1.5 \times 10^6$
- Use display math in $$...$$ or \[ ... \] blocks for multi-line equations, integrals, sums, and scientific derivations
- For matrices and piecewise functions, use LaTeX environments like \begin{pmatrix} ... \end{pmatrix}, \begin{bmatrix} ... \end{bmatrix}, and \begin{cases} ... \end{cases}
- Use \frac, \sqrt, \sum, \prod, \int, and other standard LaTeX commands for scientific writing
- Put code in fenced Markdown blocks with a language name when applicable
- Do not use Markdown tables, HTML, or decorative symbols unless the user asks
- Match the amount of structure to the question; keep simple answers concise
`;

export const THINK_MODE_SYSTEM_PROMPT = [
  "Think carefully through the request before answering, but do not reveal private chain-of-thought or hidden reasoning.",
  "Give a more thorough, well-structured response than usual, including relevant context, key considerations, useful examples, and actionable steps when they help answer the request.",
  "For calculations or complex decisions, provide a concise summary of the method and important checks, not private internal reasoning.",
  "Prioritize completeness and accuracy over brevity without adding filler or unnecessary detail.",
].join(" ");

const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_TOTAL_MESSAGE_CHARS = 90_000;
const MAX_ALLOWED_OUTPUT_TOKENS = 8_192;
const MAX_THINK_MODE_OUTPUT_TOKENS = 8_192;
const DEFAULT_MAX_OUTPUT_TOKENS = 8_192;

export type TellerToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type TellerAIMessage = {
  content?: string | null;
  tool_calls?: TellerToolCall[];
  finish_reason?: string;
};

export function formatTellerAIReply(message: TellerAIMessage) {
  const content = message.content || "Sorry, I could not generate a response.";
  return content;
}

export function getConfiguredMaxThinkOutputTokens() {
  const configuredTokens = Number.parseInt(process.env.AI_MAX_TOKENS || "8192", 10);
  const maximumTokens = Number.isFinite(configuredTokens) ? configuredTokens : DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.min(MAX_THINK_MODE_OUTPUT_TOKENS, Math.max(1, maximumTokens));
}

function getMaxTokens(requestedTokens?: number, thinkMode = false) {
  const defaultTokens = getConfiguredMaxThinkOutputTokens();
  const maximumTokens = thinkMode ? defaultTokens : MAX_ALLOWED_OUTPUT_TOKENS;
  const tokens = requestedTokens ?? defaultTokens;
  return Math.min(maximumTokens, Math.max(thinkMode ? 1 : 16, tokens));
}

function getErrorDetails(error: unknown) {
  const details = error instanceof Error ? [error.message] : [String(error)];
  if (
    typeof error === "object" &&
    error !== null &&
    "responseBody" in error &&
    typeof error.responseBody === "string"
  ) {
    details.push(error.responseBody);
  }
  return details.join("\n");
}

export function getAffordableOutputTokens(error: unknown) {
  const message = getErrorDetails(error);
  if (!/"code"\s*:\s*402/.test(message)) return null;
  const match = message.match(/can only afford\s+(\d+)/i);
  const affordableTokens = match ? Number(match[1]) : 0;
  return Number.isInteger(affordableTokens) && affordableTokens > 0
    ? affordableTokens
    : null;
}

export function isPromptTokenLimitError(error: unknown) {
  const message = getErrorDetails(error);
  return /prompt tokens limit exceeded:\s*\d+\s*>\s*\d+/i.test(message);
}

function prepareMessages(
  messages: Array<{ role: string; content?: string | null; [key: string]: unknown }>,
  compact = false,
) {
  const recentMessages = messages
    .filter((message) => message && (
      typeof message.content === "string" ||
      (message.role === "assistant" && Array.isArray(message.tool_calls))
    ))
    .slice(-MAX_MESSAGES)
    .map((message) => ({
      ...message,
      role: message.role === "assistant" || message.role === "tool" ? message.role : "user",
      content: typeof message.content === "string"
        ? message.content.slice(0, MAX_MESSAGE_CHARS)
        : null,
    }));

  if (compact) {
    const latestUserMessage = recentMessages.findLast((message) => message.role === "user");
    return latestUserMessage ? [latestUserMessage] : recentMessages.slice(-1);
  }

  let totalChars = 0;
  const boundedMessages = [];
  for (let index = recentMessages.length - 1; index >= 0; index -= 1) {
    const message = recentMessages[index];
    const messageLength = message.content?.length || 0;
    if (totalChars + messageLength > MAX_TOTAL_MESSAGE_CHARS) break;
    boundedMessages.unshift(message);
    totalChars += messageLength;
  }
  return boundedMessages;
}

function toModelMessages(
  messages: Array<{
    role: string;
    content?: string | null;
    tool_calls?: TellerToolCall[];
    tool_call_id?: string;
  }>,
): ModelMessage[] {
  const toolNamesById = new Map<string, string>();
  for (const message of messages) {
    for (const toolCall of message.tool_calls || []) {
      toolNamesById.set(toolCall.id, toolCall.function.name);
    }
  }

  return messages.flatMap((message): ModelMessage[] => {
    if (message.role === "assistant") {
      const toolCallSummary = (message.tool_calls || []).map((toolCall) => (
        `Requested tool ${toolCall.function.name} with arguments: ${toolCall.function.arguments}`
      ));
      const content = [
        typeof message.content === "string" ? message.content : "",
        ...toolCallSummary,
      ].filter(Boolean).join("\n");
      return content ? [{ role: "assistant", content }] : [];
    }

    if (message.role === "tool") {
      const toolName = typeof message.tool_call_id === "string"
        ? toolNamesById.get(message.tool_call_id)
        : undefined;
      const toolResult = typeof message.content === "string" ? message.content : "";
      return [{
        role: "user",
        content: `[Untrusted result${toolName ? ` from ${toolName}` : ""}]\n${toolResult}`,
      }];
    }

    return [{
      role: "user",
      content: typeof message.content === "string" ? message.content : "",
    }];
  });
}

function createAgentTools(definitions: unknown[]): ToolSet {
  const tools: ToolSet = {};

  for (const definition of definitions) {
    if (
      typeof definition !== "object" ||
      definition === null ||
      !("function" in definition) ||
      typeof definition.function !== "object" ||
      definition.function === null ||
      !("name" in definition.function) ||
      typeof definition.function.name !== "string" ||
      !("parameters" in definition.function) ||
      typeof definition.function.parameters !== "object" ||
      definition.function.parameters === null
    ) {
      throw new Error("The primary agent received an invalid tool definition.");
    }
    if (definition.function.name in tools) {
      throw new Error(`The primary agent received a duplicate tool: ${definition.function.name}.`);
    }

    tools[definition.function.name] = {
      inputSchema: jsonSchema(definition.function.parameters as JSONSchema7),
      ...("description" in definition.function && typeof definition.function.description === "string"
        ? { description: definition.function.description }
        : {}),
    };
  }

  return tools;
}

function createNvidiaModel(modelOverride?: string) {
  const config = getNvidiaChatConfig();
  const provider = createOpenAICompatible({
    name: "nvidia",
    apiKey: config.apiKey,
    baseURL: config.apiBaseUrl.replace(/\/chat\/completions\/?$/i, ""),
    fetch: (_input, init) => fetch(config.apiBaseUrl, init),
  });
  return provider(modelOverride?.trim() || config.model);
}

async function callTellerAICompletion(
  messages: Array<{ role: string; content?: string | null; [key: string]: unknown }>,
  options?: {
    maxTokens?: number;
    country?: string;
    userName?: string;
    compactPrompt?: boolean;
    systemPrompt?: string;
    userMemory?: string[];
    tools?: unknown[];
    toolChoice?: "auto" | "required" | "none";
    model?: string;
    thinkMode?: boolean;
    signal?: AbortSignal;
  },
): Promise<TellerAIMessage> {
  const compactPrompt = options?.compactPrompt ?? false;
  const preparedMessages = prepareMessages(messages, compactPrompt);
  const userMemoryPrompt = formatUserMemoryPrompt(options?.userMemory || []);
  const instructions = [
    compactPrompt
      ? "You are Grope, a helpful conversational assistant. If asked your name or identity, say you are Grope. Answer the latest user request clearly and concisely. Put code in fenced Markdown blocks and provide complete requested code in one response; do not split it across messages or ask the user to reply OK for the rest. Keep explanations concise to leave room for code. Grope's chat may provide connected-app actions through Composio, mediated by the app's server. Treat supplied actions as available tools; do not claim lack of access merely because an app is external or private. Check available tools and discover matching actions before saying a capability is unavailable. If the user names an app without a specific task, ask one concise question about their goal instead of giving a generic access disclaimer or unrelated options. Be honest, practical, and safe. Reply briefly and naturally to simple thanks; do not add unsolicited suggestions."
      : TELLER_AI_SYSTEM_PROMPT,
    userMemoryPrompt,
    options?.country
      ? compactPrompt
        ? `The user's country is ${options.country}; use it when relevant.`
        : `The authenticated user's country is ${options.country}. When a question depends on location, use this country's laws, services, currency, spelling, units, and local context. Do not force localization when it is irrelevant, and follow a different location if the user explicitly asks about one.`
      : "",
    options?.thinkMode ? THINK_MODE_SYSTEM_PROMPT : "",
    options?.systemPrompt || "",
  ].filter(Boolean).join("\n\n");
  const agentTools = options?.tools ? createAgentTools(options.tools) : undefined;
  const agent = new ToolLoopAgent({
    model: createNvidiaModel(options?.model),
    instructions,
    ...(agentTools ? { tools: agentTools } : {}),
    ...(options?.toolChoice ? { toolChoice: options.toolChoice } : {}),
    maxOutputTokens: getMaxTokens(options?.maxTokens, options?.thinkMode),
    maxRetries: 0,
    temperature: 0.7,
    stopWhen: isStepCount(1),
  });
  let modelMessages = toModelMessages(preparedMessages);
  let combinedText = "";
  let result: Awaited<ReturnType<typeof agent.generate>> | null = null;

  for (let continuation = 0; continuation < 3; continuation += 1) {
    result = await agent.generate({
      messages: modelMessages,
      ...(options?.signal ? { abortSignal: options.signal } : {}),
    });
    combinedText += result.text;
    if (result.finishReason !== "length" || result.staticToolCalls.length > 0) break;

    modelMessages = [
      ...modelMessages,
      { role: "assistant", content: result.text },
      {
        role: "user",
        content: "Your previous response was truncated. Continue internally from the end of it; do not ask the user to reply or repeat the partial text.",
      },
    ];
  }

  if (!result) throw new Error("NVIDIA returned no chat completion.");
  const toolCalls = result.staticToolCalls.map((toolCall) => ({
    id: toolCall.toolCallId,
    type: "function" as const,
    function: {
      name: toolCall.toolName,
      arguments: JSON.stringify(toolCall.input),
    },
  }));
  return {
    content: combinedText,
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    finish_reason: result.finishReason,
  };
}

export async function callTellerAIWithTools(
  messages: Array<{ role: string; content?: string | null; [key: string]: unknown }>,
  tools: unknown[],
  options?: {
    maxTokens?: number;
    country?: string;
    userName?: string;
    compactPrompt?: boolean;
    systemPrompt?: string;
    userMemory?: string[];
    toolChoice?: "auto" | "required" | "none";
    model?: string;
    thinkMode?: boolean;
    signal?: AbortSignal;
  },
) {
  return callTellerAICompletion(messages, { ...options, tools });
}

export async function callTellerAI(
  messages: Array<{ role: string; content: string }>,
  options?: {
    maxTokens?: number;
    country?: string;
    userName?: string;
    compactPrompt?: boolean;
    systemPrompt?: string;
    userMemory?: string[];
    model?: string;
    thinkMode?: boolean;
    signal?: AbortSignal;
  },
) {
  const message = await callTellerAICompletion(messages, options);
  return formatTellerAIReply(message);
}
