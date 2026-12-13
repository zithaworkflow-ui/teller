import { callNvidiaChatCompletion } from "@/lib/nvidia-chat";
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
If a requested code response is too long to provide completely in one message, do not start an incomplete code block: explain briefly and ask the user to reply "OK" before continuing. After approval, provide the code in complete, clearly labeled parts, close every code fence, and ask for another "OK" only when another part is needed. When continuing, resume at the exact point reached without repeating previous code.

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
const MAX_ALLOWED_OUTPUT_TOKENS = 2_048;
const MAX_THINK_MODE_OUTPUT_TOKENS = 8_192;
const DEFAULT_MAX_OUTPUT_TOKENS = 2_048;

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

function addOutputLimitNotice(content: string) {
  const fenceCount = content.match(/^[ \t]*```[^\r\n]*$/gm)?.length ?? 0;
  const completedContent = fenceCount % 2 === 1 ? `${content}\n\`\`\`` : content;
  return `${completedContent}\n\nThe response reached its length limit before it was complete. Reply **OK** and I'll continue from where I stopped.`;
}

export function formatTellerAIReply(message: TellerAIMessage) {
  const content = message.content || "Sorry, I could not generate a response.";
  return message.finish_reason === "length" ? addOutputLimitNotice(content) : content;
}

export function getConfiguredMaxThinkOutputTokens() {
  const configuredTokens = Number.parseInt(process.env.AI_MAX_TOKENS || "2048", 10);
  const maximumTokens = Number.isFinite(configuredTokens) ? configuredTokens : DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.min(MAX_THINK_MODE_OUTPUT_TOKENS, Math.max(1, maximumTokens));
}

function getMaxTokens(requestedTokens?: number, thinkMode = false) {
  const defaultTokens = getConfiguredMaxThinkOutputTokens();
  const maximumTokens = thinkMode ? defaultTokens : MAX_ALLOWED_OUTPUT_TOKENS;
  const tokens = requestedTokens ?? defaultTokens;
  return Math.min(maximumTokens, Math.max(thinkMode ? 1 : 16, tokens));
}

export function getAffordableOutputTokens(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (!/"code"\s*:\s*402/.test(message)) return null;
  const match = message.match(/can only afford\s+(\d+)/i);
  const affordableTokens = match ? Number(match[1]) : 0;
  return Number.isInteger(affordableTokens) && affordableTokens > 0
    ? affordableTokens
    : null;
}

export function isPromptTokenLimitError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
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
  const data = await callNvidiaChatCompletion<{
    choices?: { message?: TellerAIMessage; finish_reason?: string }[];
  }>({
      max_tokens: getMaxTokens(options?.maxTokens, options?.thinkMode),
      messages: [
        {
          role: "system",
          content: [
            compactPrompt
              ? "You are Grope, a helpful conversational assistant. If asked your name or identity, say you are Grope. Answer the latest user request clearly and concisely. Put code in fenced Markdown blocks. If requested code is too long for one message, ask the user to reply OK before continuing; after approval, provide complete, closed-fence parts without repeating earlier code. If a response is cut off, continue from the exact point when the user replies OK. Grope's chat may provide connected-app actions through Composio, mediated by the app's server. Treat supplied actions as available tools; do not claim you lack access merely because an app is external or private. Check available tools and discover matching actions before saying a capability is unavailable. If the user names an app without a specific task, ask one concise question about their goal instead of giving a generic access disclaimer or unrelated options. Be honest, practical, and safe. Reply briefly and naturally to simple thanks; do not add unsolicited suggestions."
              : TELLER_AI_SYSTEM_PROMPT,
            userMemoryPrompt,
            options?.country
              ? compactPrompt
                ? `The user's country is ${options.country}; use it when relevant.`
                : `The authenticated user's country is ${options.country}. When a question depends on location, use this country's laws, services, currency, spelling, units, and local context. Do not force localization when it is irrelevant, and follow a different location if the user explicitly asks about one.`
              : "",
            options?.thinkMode ? THINK_MODE_SYSTEM_PROMPT : "",
            options?.systemPrompt || "",
          ].filter(Boolean).join("\n\n"),
        },
        ...preparedMessages,
      ],
      ...(options?.tools
        ? { tools: options.tools, tool_choice: options.toolChoice || "auto" }
        : {}),
      temperature: 0.7,
  }, options?.model, options?.signal);

  const choice = data.choices?.[0];
  const message = choice?.message;
  if (!message) throw new Error("The AI service returned an empty response.");
  return { ...message, finish_reason: choice.finish_reason };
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
