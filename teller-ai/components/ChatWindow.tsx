"use client";

import { useAppAuth } from "@/components/Auth0Provider";
import AnamCallButton from "@/components/AnamCallButton";
import PayPalUpgradeButton from "@/components/PayPalUpgradeButton";
import Image from "next/image";
import {
  Archive,
  ArrowUp,
  ArrowLeft,
  AlertTriangle,
  BrainCircuit,
  Bold,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileText,
  Images,
  ImagePlus,
  Italic,
  LayoutGrid,
  Link2,
  List,
  ListOrdered,
  LoaderCircle,
  Mic,
  MapPin,
  Orbit,
  Pencil,
  PenLine,
  Paperclip,
  Pilcrow,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Moon,
  Monitor,
  Type,
  Wrench,
  Volume2,
  VenetianMask,
  X,
} from "lucide-react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { cleanTitleText, createFallbackTitle, isValidConversationTitle } from "@/lib/title-generation";
import { encodeAudioChunksToWav } from "@/lib/recording-audio";
import { getExplicitMemoryRequest } from "@/lib/user-memory";
import { THINK_MODE_USAGE_COST } from "@/lib/plans";
import { shouldAutomaticallyThink } from "@/lib/think-intent";
import type { CodeProjectVerification } from "@/lib/code-generation-types";
import {
  inferDocumentIntent,
  requestsImagesInDocument,
} from "@/lib/document-intent";
import { inferCodeIntentHeuristic } from "@/lib/code-intent-heuristic";
import { formatTextForSpeech, splitTextForSpeech } from "@/lib/voice-format";
import {
  analyzeChatAnomalies,
  isChatAnomaly,
  type ChatAnomaly,
} from "@/lib/anomaly-intent";
import { DEFAULT_ANOMALY_REVIEWER_EMAILS } from "@/lib/anomaly-reviewer-access";

type PromptAction = "image" | "write" | "search" | "code";

const PROMPT_SUGGESTIONS = [
  { action: "image", label: "Create or edit image", icon: ImagePlus },
  { action: "write", label: "Write or edit", icon: PenLine },
  { action: "search", label: "Search the web", icon: Search },
  { action: "code", label: "Write code", icon: Code2 },
] satisfies Array<{ action: PromptAction; label: string; icon: typeof ImagePlus }>;

const IMAGE_PROMPT_TEMPLATES = [
  {
    label: "Awkward Paint doodle",
    thumbnail: "/image-templates/awkward-doodle.svg",
    alt: "Rough mouse-drawn person on a white canvas",
    prompt: "Redraw the attached image in the most clumsy, scribbly, and utterly pathetic way possible. Use a white background, and make it look like it was drawn in an old computer painting program with a mouse. It should be vaguely similar but also not really, kind of matching but also off in a confusing, awkward way, with that low-quality pixel-by-pixel feel that really emphasizes how ridiculously bad it is. Actually, you know what, whatever, just draw it however you want.",
  },
  {
    label: "Sticker illustration",
    thumbnail: "/image-templates/sticker.svg",
    alt: "Bright outlined character sticker",
    prompt: "Create a playful sticker illustration of the requested subject, with bold clean outlines, simple shapes, bright colors, and a thick white die-cut border.",
  },
  {
    label: "Retro pixel art",
    thumbnail: "/image-templates/pixel-art.svg",
    alt: "Small retro pixel-art character",
    prompt: "Create a charming low-resolution pixel-art illustration of the requested subject, using crisp square pixels, a limited color palette, and a nostalgic retro-game look.",
  },
  {
    label: "Cinematic realism",
    thumbnail: "/image-templates/cinematic-realism.svg",
    alt: "Cinematic subject beneath dramatic light",
    prompt: "Create a cinematic, photorealistic image of the requested subject with dramatic directional lighting, realistic textures, a shallow depth of field, and a polished film-still composition.",
  },
  {
    label: "Clay 3D character",
    thumbnail: "/image-templates/clay-3d.svg",
    alt: "Friendly colorful clay-style character",
    prompt: "Create a friendly 3D clay character illustration of the requested subject, using soft rounded forms, subtle fingerprints and clay texture, warm studio lighting, and a clean colorful background.",
  },
  {
    label: "Watercolor artwork",
    thumbnail: "/image-templates/watercolor.svg",
    alt: "Soft watercolor landscape",
    prompt: "Create a delicate watercolor artwork of the requested subject, using translucent washes, visible paper texture, soft color blooms, organic brush strokes, and a gently imperfect handcrafted look.",
  },
] as const;

const WRITE_PROMPT_TEMPLATES = [
  {
    label: "Rewrite for clarity",
    prompt: "Rewrite my text so it feels clearer, cleaner, and easier to read. Here is my text:",
  },
  {
    label: "Improve flow",
    prompt: "Improve the flow of my text so it reads smoothly and naturally. Here is my text:",
  },
  {
    label: "Strengthen an argument",
    prompt: "Strengthen the argument in my text so it is more convincing, logical, and well-supported. Here is my text:",
  },
] as const;

const PROMPT_ACTION_ICON_COLORS: Record<PromptAction, string> = {
  image: "text-fuchsia-300",
  write: "text-amber-300",
  search: "text-emerald-300",
  code: "text-violet-300",
};

const PENDING_IMAGE_REQUEST_KEY = "teller-pending-image-request";

type Message = {
  role: "user" | "assistant";
  content: string;
  createdAt?: number;
  promptAction?: PromptAction;
  choices?: string[];
  pendingAction?: PendingAppAction;
  imageUrl?: string;
  imageStoragePath?: string;
  imageReferenceDataUrl?: string;
  imageDescription?: string;
  videoUrl?: string;
  videoStoragePath?: string;
  videoDescription?: string;
  codeAgentAnomalyId?: string;
  imageSearchResults?: SearchedImageResult[];
  file?: {
    name: string;
    type: string;
    size: number;
    dataUrl: string;
    storagePath?: string;
    mediaId?: string;
  } | null;
  documentFiles?: ChatDocumentFile[];
};

type ChatResponsePayload = {
  reply?: string;
  usageCount?: number | null;
  errorIntent?: "GENERATE_IMAGE";
  imageIntentHasOther?: boolean;
  choices?: unknown;
  imageSearchResults?: unknown;
  mapEmbedUrl?: unknown;
  error?: string;
  memoryAction?: boolean;
  pendingAction?: unknown;
};

type SearchedImageResult = {
  title: string;
  imageUrl: string;
  sourcePageUrl: string;
  mediaId?: string;
  fileName?: string;
  fileSize?: number;
  contentType?: "image/jpeg";
  width?: number;
  height?: number;
};

type AgentMode = "teller" | "maps" | "monday" | "code";

type PendingAppAction = {
  id: string;
  type:
    | "composio.multi_execute"
    | "documentero.generate_document"
    | "office_word.create_document"
    | "office_word.edit_document"
    | "excel.create_workbook"
    | "excel.edit_workbook"
    | "powerpoint.create_presentation"
    | "powerpoint.edit_presentation";
  actions: Array<{
    toolSlug: string;
    description: string;
    arguments: Record<string, unknown>;
  }>;
};

type HistoryItem = {
  id: string;
  title: string;
  agent?: AgentMode;
  mapQuery?: string;
  mapEmbedUrl?: string | null;
  messages: Message[];
  updatedAt: number;
};

type IntegrationToolkit = {
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  connected: boolean;
  accountId?: string | null;
  autoInstalled?: boolean;
  requiresLogin?: boolean;
};

const INTEGRATION_CATEGORIES = [
  "Productivity & Workflow",
  "Developer Tools & Coding",
  "Creativity & Design",
  "Data & Analytics",
  "Business, Sales & Marketing",
  "Everyday Errands & Lifestyle",
] as const;

type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number] | "Other";

const INTEGRATION_FAVICON_DOMAINS: Record<string, string> = {
  gmail: "gmail.com",
  googlegmail: "gmail.com",
  googledrive: "drive.google.com",
  googlecalendar: "calendar.google.com",
  googledocs: "docs.google.com",
  googlesheets: "sheets.google.com",
  notion: "notion.so",
  slack: "slack.com",
  github: "github.com",
  gitlab: "gitlab.com",
  dropbox: "dropbox.com",
  microsoftteams: "teams.microsoft.com",
  outlook: "outlook.com",
  microsoftoutlook: "outlook.com",
  onedrive: "onedrive.live.com",
  trello: "trello.com",
  asana: "asana.com",
  airtable: "airtable.com",
  linear: "linear.app",
  jira: "atlassian.com",
  figma: "figma.com",
  canva: "canva.com",
  zoom: "zoom.us",
  hubspot: "hubspot.com",
  salesforce: "salesforce.com",
  stripe: "stripe.com",
  paypal: "paypal.com",
  spotify: "spotify.com",
  youtube: "youtube.com",
  mailchimp: "mailchimp.com",
  intercom: "intercom.com",
  zendesk: "zendesk.com",
  shopify: "shopify.com",
};

function getIntegrationLogoUrl(toolkit: IntegrationToolkit) {
  if (toolkit.logo) return toolkit.logo;

  const slug = toolkit.slug.toLowerCase().replace(/[^a-z0-9]/g, "");
  const name = toolkit.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const domain = INTEGRATION_FAVICON_DOMAINS[slug] ??
    INTEGRATION_FAVICON_DOMAINS[name] ??
    `${slug || name || "app"}.com`;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

const CATEGORY_KEYWORDS: Record<Exclude<IntegrationCategory, "Other">, string[]> = {
  "Productivity & Workflow": [
    "google drive", "gdrive", "gmail", "google calendar", "googlecalendar", "gcal",
    "google docs", "googledocs", "google sheets", "googlesheets", "notion", "dropbox",
    "outlook", "todoist", "onedrive", "microsoft", "teams", "slack", "trello",
    "asana", "monday", "evernote", "airtable", "basecamp", "clickup", "confluence",
  ],
  "Developer Tools & Coding": [
    "github", "gitlab", "bitbucket", "supabase", "softr", "base44",
    "netlify", "render", "railway", "firebase", "postgres", "mysql", "mongodb",
    "redis", "replit", "docker", "sentry", "postman", "digitalocean", "aws",
    "linear", "jira", "codesandbox", "cloudflare", "huggingface",
  ],
  "Creativity & Design": [
    "canva", "figma", "adobe", "runway", "gamma", "freepik", "unsplash",
    "midjourney", "loom", "miro", "spotify", "youtube", "picsart", "capcut",
  ],
  "Data & Analytics": [
    "snowflake", "databricks", "bigquery", "tableau", "looker", "metabase",
    "powerbi", "googleanalytics", "mixpanel", "amplitude", "segment", "mode",
    "hex", "dbt", "redash", "dune", "graph", "chart",
  ],
  "Business, Sales & Marketing": [
    "salesforce", "hubspot", "pipedrive", "zoho", "intercom", "zendesk",
    "mailchimp", "linkedin", "typeform", "calendly", "zoom", "meet", "crm",
    "marketing", "campaign", "apollo", "klaviyo", "stripe", "paypal",
  ],
  "Everyday Errands & Lifestyle": [
    "opentable", "instacart", "doordash", "uber", "booking", "lyft", "grubhub",
    "deliveroo", "yelp", "eventbrite", "airbnb", "expedia", "travel",
  ],
};

function getIntegrationCategory(toolkit: IntegrationToolkit): IntegrationCategory {
  const haystack = `${toolkit.slug} ${toolkit.name}`.toLocaleLowerCase();
  for (const category of INTEGRATION_CATEGORIES) {
    if (CATEGORY_KEYWORDS[category].some((keyword) => haystack.includes(keyword))) {
      return category;
    }
  }
  return "Other";
}

function isToolkitInstalled(toolkit: IntegrationToolkit) {
  return toolkit.connected || (toolkit.autoInstalled === true && toolkit.requiresLogin !== true);
}

const GOOGLE_MAPS_EMBED_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_API_KEY || "";

type MapRequest = {
  origin: string | null;
  destination: string;
  mode: "driving" | "walking" | "bicycling" | "transit";
};

function parseMapRequest(query: string): MapRequest {
  const cleanedQuery = query.trim().slice(0, 500);
  const routeMatch = cleanedQuery.match(
    /\bfrom\s+(.+?)\s+to\s+(.+?)(?=\s+(?:via|using)\b|[?.!,;]|$)/i,
  ) || cleanedQuery.match(
    /\bdirections?\s+between\s+(.+?)\s+and\s+(.+?)(?=[?.!,;]|$)/i,
  );
  const modeMatch = cleanedQuery.match(/\b(driving|walking|bicycling|cycling|transit)\b/i);
  const mode = modeMatch?.[1].toLowerCase();
  const travelMode = mode === "walking"
    ? "walking"
    : mode === "bicycling" || mode === "cycling"
      ? "bicycling"
      : mode === "transit"
        ? "transit"
        : "driving";

  if (routeMatch) {
    return {
      origin: routeMatch[1].trim().slice(0, 200),
      destination: routeMatch[2].trim().slice(0, 200),
      mode: travelMode,
    };
  }

  const destinationMatch = cleanedQuery.match(/\b(?:map|show|find|search|locate|where(?:\s+is)?)\s+(.+?)(?=[?.!,;]|$)/i);
  return {
    origin: null,
    destination: (destinationMatch?.[1] || cleanedQuery).trim().slice(0, 200),
    mode: travelMode,
  };
}

function getMapEmbedUrl(query: string, apiKey: string) {
  const mapRequest = parseMapRequest(query);
  const mapUrl = new URL(
    `https://www.google.com/maps/embed/v1/${mapRequest.origin ? "directions" : "search"}`,
  );
  mapUrl.searchParams.set("key", apiKey);
  if (mapRequest.origin) {
    mapUrl.searchParams.set("origin", mapRequest.origin);
    mapUrl.searchParams.set("destination", mapRequest.destination);
    mapUrl.searchParams.set("mode", mapRequest.mode);
  } else {
    mapUrl.searchParams.set("q", mapRequest.destination);
  }
  return mapUrl.toString();
}

function isGoogleMapsEmbedUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "www.google.com" &&
      url.pathname.startsWith("/maps/embed");
  } catch {
    return false;
  }
}

function getGoogleMapsLink(query: string) {
  const mapRequest = parseMapRequest(query);
  const mapUrl = new URL("https://www.google.com/maps/dir/");
  if (mapRequest.origin) {
    mapUrl.searchParams.set("api", "1");
    mapUrl.searchParams.set("origin", mapRequest.origin);
    mapUrl.searchParams.set("destination", mapRequest.destination);
    mapUrl.searchParams.set("travelmode", mapRequest.mode);
  } else {
    mapUrl.pathname = "/maps/search/";
    mapUrl.searchParams.set("api", "1");
    mapUrl.searchParams.set("query", mapRequest.destination);
  }
  return mapUrl.toString();
}

type GeneratedImage = {
  id: string;
  historyId: string;
  createdAt: string;
  imageUrl: string;
};

type GeneratedFile = {
  id: string;
  historyId: string;
  createdAt: string;
  fileName: string;
  contentType: string;
  fileSize: number;
};

type FileHistoryPreviewItem =
  | { key: string; kind: "image"; image: GeneratedImage }
  | { key: string; kind: "file"; file: GeneratedFile };

type HistoryFilePreviewState =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; url: string }
  | { key: string; status: "error"; message: string };

type ChatDocumentFile = {
  id?: string;
  fileName: string;
  contentType: string;
  fileSize?: number;
  dataUrl?: string;
  projectVerification?: CodeProjectVerification | null;
};

function parseProjectVerificationHeader(value: string | null): CodeProjectVerification | null {
  if (value === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeURIComponent(value));
  } catch {
    throw new Error("Project verification details could not be read.");
  }
  if (parsed === null) return null;
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Project verification details were invalid.");
  }
  const verification = parsed as Record<string, unknown>;
  if (
    (verification.kind !== "static" && verification.kind !== "application") ||
    !Array.isArray(verification.checks) ||
    !verification.checks.every((check): check is string => typeof check === "string")
  ) {
    throw new Error("Project verification details were invalid.");
  }
  return { kind: verification.kind, checks: verification.checks };
}

function formatFileSize(fileSize: number) {
  return fileSize < 1024 * 1024
    ? `${Math.max(1, Math.round(fileSize / 1024))} KB`
    : `${(fileSize / 1024 / 1024).toFixed(1)} MB`;
}

function getOfficeDocumentBrand(file: ChatDocumentFile) {
  const fileName = file.fileName.toLowerCase();
  if (
    fileName.endsWith(".docx") ||
    file.contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return { name: "Word", extension: "DOCX" };
  }
  if (
    fileName.endsWith(".xlsx") ||
    file.contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return { name: "Excel", extension: "XLSX" };
  }
  if (
    fileName.endsWith(".pptx") ||
    file.contentType === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ) {
    return { name: "PowerPoint", extension: "PPTX" };
  }
  return null;
}

function DocumentFileBadge({
  file,
  large = false,
}: {
  file: Pick<ChatDocumentFile, "fileName" | "contentType">;
  large?: boolean;
}) {
  const brand = getOfficeDocumentBrand(file);
  const extension = file.fileName.split(".").pop()?.toUpperCase();
  const isZip = file.fileName.toLowerCase().endsWith(".zip") || file.contentType === "application/zip";
  const iconUrl = brand
    ? `https://static2.sharepointonline.com/files/fabric/assets/item-types/96/${brand.extension.toLowerCase()}.svg`
    : null;

  return (
    <div
      role="img"
      className={`flex shrink-0 flex-col items-center justify-center gap-1 rounded-lg border ${
        isZip ? "border-emerald-500/25 bg-emerald-950/30" : "border-neutral-700 bg-neutral-950"
      } ${
        large ? "h-20 w-20" : "h-14 w-12"
      }`}
      aria-label={brand ? `Microsoft ${brand.name} ${brand.extension} file` : `${extension || "Document"} file`}
    >
      {iconUrl ? (
        <Image src={iconUrl} alt="" width={96} height={96} unoptimized className="h-full w-full object-contain" />
      ) : isZip ? (
        <>
          <Archive size={large ? 56 : 40} className="text-emerald-300" aria-hidden="true" />
          <span className="text-[9px] font-bold leading-none tracking-wide text-emerald-200">ZIP</span>
        </>
      ) : (
        <>
          <FileText size={22} className="text-neutral-400" aria-hidden="true" />
          {extension && <span className="text-[9px] font-bold leading-none tracking-wide text-neutral-300">{extension}</span>}
        </>
      )}
    </div>
  );
}

function ChatDocumentCard({
  file,
  onDownload,
  compact,
}: {
  file: ChatDocumentFile;
  onDownload: () => void;
  compact: boolean;
}) {
  const [isDownloadMenuOpen, setIsDownloadMenuOpen] = useState(false);
  const brand = getOfficeDocumentBrand(file);
  const isZip = file.fileName.toLowerCase().endsWith(".zip") || file.contentType === "application/zip";

  return (
    <article className={isZip
      ? "mb-3 flex w-full max-w-full flex-wrap items-start gap-4 rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-neutral-900 via-neutral-900 to-emerald-950/30 p-4 text-neutral-200 shadow-xl shadow-emerald-950/20"
      : `mb-3 ${compact ? "inline-flex w-fit" : "flex w-full"} max-w-full items-center gap-3 rounded-xl border border-neutral-700/80 bg-neutral-900/80 p-3 text-neutral-200 shadow-sm`
    }>
      <DocumentFileBadge file={file} large={isZip} />
      <div className="min-w-0 flex-1">
        {isZip && (
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-200">
              Generated project
            </p>
            {file.projectVerification?.kind === "application" && file.projectVerification.checks.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                <Check size={11} aria-hidden="true" />
                Verified
              </span>
            )}
            {file.projectVerification?.kind === "static" && (
              <span className="rounded-full bg-neutral-800 px-2 py-0.5 text-[10px] font-medium text-neutral-300">
                Static project
              </span>
            )}
          </div>
        )}
        <p
          className={`${compact && !isZip ? "max-w-[min(30rem,calc(100vw-14rem))]" : "max-w-full"} truncate text-sm font-medium text-neutral-100`}
          title={file.fileName}
        >
          {file.fileName}
        </p>
        <p className="mt-1 text-xs text-neutral-400">
          {brand
            ? `Microsoft ${brand.name} document`
            : isZip
              ? `ZIP archive${file.fileSize ? ` · ${formatFileSize(file.fileSize)}` : ""}`
              : "Document"}
        </p>
      </div>
      {isZip ? (
        <button
          type="button"
          onClick={onDownload}
          aria-label={`Download project ZIP ${file.fileName}`}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
        >
          <Download size={14} aria-hidden="true" />
          Download ZIP
        </button>
      ) : (
        <div
          className="relative shrink-0"
          onBlur={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
              setIsDownloadMenuOpen(false);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setIsDownloadMenuOpen(false);
          }}
        >
          <button
            type="button"
            onClick={() => setIsDownloadMenuOpen((open) => !open)}
            aria-label={`Download options for ${file.fileName}`}
            aria-haspopup="menu"
            aria-expanded={isDownloadMenuOpen}
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-xs font-medium text-neutral-100 transition hover:border-neutral-600 hover:bg-neutral-700"
          >
            <Download size={14} aria-hidden="true" />
            <span>Download</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          {isDownloadMenuOpen && (
            <div
              role="menu"
              aria-label={`Download ${file.fileName}`}
              className="absolute right-0 top-full z-30 mt-1 min-w-40 rounded-lg border border-neutral-700 bg-neutral-900 p-1 shadow-xl"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setIsDownloadMenuOpen(false);
                  onDownload();
                }}
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-neutral-200 transition hover:bg-neutral-800 hover:text-white"
              >
                <Download size={14} aria-hidden="true" />
                Download file
              </button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

type Theme = "auto" | "dark" | "light";
type VoiceReplySegment = { text: string; duration: number };
function getTellerGreeting() {
  return "Hello! What would you like me to help you accomplish?";
}

function getHistoryAgent(agent: unknown): AgentMode {
  return agent === "maps" || agent === "monday" || agent === "code" ? agent : "teller";
}

type SpeechRecognitionResultLike = { 0: { transcript: string } };
type SpeechRecognitionEventLike = { results: ArrayLike<SpeechRecognitionResultLike> };
type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;
type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "The request failed.";
}

function getVoiceReplySegments(content: string, durations: number[]): VoiceReplySegment[] {
  const chunks = splitTextForSpeech(formatTextForSpeech(content));
  if (!chunks.length) return [];

  const chunkDurations = durations.length === chunks.length
    ? durations
    : (() => {
        const totalDuration = durations.reduce((total, duration) => total + duration, 0) || chunks.length;
        const totalLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
        return chunks.map((chunk) => totalDuration * chunk.length / totalLength);
      })();

  return chunks.map((text, index) => ({ text, duration: chunkDurations[index] }));
}

function getCurrentVoiceReplySegment(audio: HTMLAudioElement, segments: VoiceReplySegment[]) {
  let elapsed = 0;
  for (const segment of segments) {
    elapsed += segment.duration;
    if (audio.currentTime < elapsed) return segment.text;
  }
  return segments[segments.length - 1]?.text || "";
}

function getVoiceContent(message: Message) {
  return message.imageUrl && message.imageDescription
    ? message.imageDescription
    : message.content;
}

function getPromptActionMessageContent(message: Message) {
  if (message.role !== "user" || message.promptAction !== "image") return message.content;

  const prompt = message.content
    .replace(/^\s*create\s+(?:an?|a)\s+image(?:\s+or\s+sticker)?\s*/i, "")
    .replace(/^\s*create\s+or\s+edit\s+image\s*/i, "")
    .trim();
  if (!prompt) return "Create an image";
  if (/^of\b/i.test(prompt)) return `Create an image ${prompt}`;
  if (/^(?:a|an)\b/i.test(prompt)) return `Create an image of ${prompt}`;
  return `Create an image: ${prompt}`;
}

function resizePromptInput(textarea: HTMLTextAreaElement | null) {
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function getModeGreeting(agent: AgentMode) {
  if (agent === "maps") return "Hi! I’m CyberMaps. What place or route would you like to explore?";
  if (agent === "monday") return "Hi! I’m your monday.com agent. What would you like to find or manage?";
  if (agent === "code") return "Hi! I’m Code Fixer. What should I inspect or fix in the Grod repository?";
  return getTellerGreeting();
}

const IMAGE_ARTIFACT_PATTERN = /\b(?:pic|picture|image|photo|photograph|artwork|illustration|drawing|painting|logo|icon|avatar|poster|banner|wallpaper|diagram|graphic|thumbnail|cover art)\b/i;

function isImageGenerationPrompt(prompt: string) {
  const generationIntent = /\b(?:make|create|generate|draw|design|show|produce|render|paint|illustrate|want|need)\b/i;
  const asksToDrawSubject = /\b(?:draw|paint|illustrate)\s+(?:me\s+)?(?:a|an)\s+\w+/i.test(prompt);
  return (IMAGE_ARTIFACT_PATTERN.test(prompt) || asksToDrawSubject) && generationIntent.test(prompt);
}

function isExplicitImageGenerationRequest(prompt: string) {
  const asksForPrompt = /\b(?:write|draft|compose|improve|refine|suggest)\b[\s\S]{0,60}\bprompt\b/i.test(prompt) ||
    /\b(?:create|generate|design|make)\s+(?:me\s+)?(?:an?\s+)?(?:image\s+)?prompt\b/i.test(prompt);
  const asksHowTo = /\b(?:how to|how do i|how can i)\b/i.test(prompt);
  const generationAction = /\b(?:create|generate|draw|design|make|produce|render|paint|illustrate)\b/i;
  const asksToDrawSubject = /\b(?:draw|paint|illustrate)\s+(?:me\s+)?(?:a|an)\s+\w+/i.test(prompt);
  const explicitlyGeneratesImage = /\b(?:create|generate|draw|design|make|produce|render|paint|illustrate)\s+(?:(?:me|us)\s+)?(?:(?:a|an|the|new|original|custom)\s+)?(?:pic|picture|image|photo|photograph|artwork|illustration|drawing|painting|logo|icon|avatar|poster|banner|wallpaper|diagram|graphic|thumbnail|cover art)\b/i.test(prompt) ||
    asksToDrawSubject;
  const requestsVisual = /\b(?:i want|i need|i would like|i'd like)\b[\s\S]{0,50}\b(?:image|picture|photo|photograph|artwork|illustration|drawing|painting|logo|icon|avatar|poster|banner|wallpaper|diagram|graphic|thumbnail|cover art)\b/i.test(prompt) ||
    /\b(?:show|give)\s+me\b[\s\S]{0,35}\b(?:image|picture|photo|photograph|artwork|illustration|drawing|painting)\b[\s\S]{0,30}\bof\b/i.test(prompt);
  if (inferDocumentIntent(prompt) && requestsImagesInDocument(prompt)) {
    return !asksForPrompt && !asksHowTo && explicitlyGeneratesImage;
  }
  return !asksForPrompt &&
    !asksHowTo &&
    ((generationAction.test(prompt) && IMAGE_ARTIFACT_PATTERN.test(prompt)) ||
      asksToDrawSubject ||
      requestsVisual);
}

const VIDEO_ARTIFACT_PATTERN =
  /\b(?:video|clip|movie|animation|motion clip|reel|cinematic|footage)\b/i;

function isExplicitVideoGenerationRequest(prompt: string) {
  if (/\b(?:how to|how do i|how can i|write|draft|improve|refine)\b/i.test(prompt)) return false;
  return /\b(?:create|generate|make|produce|render|animate)\b/i.test(prompt) &&
    VIDEO_ARTIFACT_PATTERN.test(prompt);
}

function extractVisualDetails(content: string) {
  const marker = /\bvisual details of (?:the )?image\s*:\s*/i;
  const match = marker.exec(content);
  if (!match) return null;

  const context = content.slice(0, match.index).trim();
  const visualDetails = content.slice(match.index + match[0].length).trim();
  if (!visualDetails) return null;

  return context
    ? `Context: ${context}\nVisual direction: ${visualDetails}`
    : visualDetails;
}

function isImageModificationPrompt(prompt: string) {
  return /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:edit|modify|change|alter|transform|turn|convert|restyle|redesign|enhance|retouch|recolor|colorize|crop|add|remove|replace|erase|blur)\b/i.test(prompt) ||
    /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:make|create|generate|draw|design)\s+(?:it|this|the image|the photo|the picture|an? (?:new )?(?:image|photo|picture))\b/i.test(prompt) ||
    /\b(?:make|create|generate)\s+(?:it|this|the image|the photo|the picture|an? (?:new )?(?:image|photo|picture))\b/i.test(prompt) ||
    /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:make|keep)\s+(?:it|this|that)\s+\w+/i.test(prompt) ||
    /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:make|change|turn)\s+(?:the|its|their)\s+(?:background|sky|lighting|colors?|colours?|clothing|outfit|subject|character|object|item|thing|element|style|composition)\b/i.test(prompt) ||
    /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:make|create|generate)\s+(?:another|a different|a new version|a variation)\b/i.test(prompt);
}

function isImageVariationPrompt(prompt: string) {
  return /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:(?:make|create|generate|draw|design|show|give me)\s+)?(?:(?:me|us)\s+)?(?:another|a different|a new|one more)\s+(?:image|picture|photo|artwork|illustration|one|version|variation)\b/i.test(prompt) ||
    /^\s*(?:(?:please|can you|could you|would you)\s+)*(?:try again|try another|do another one)\b/i.test(prompt);
}

function isImageReferencePrompt(prompt: string) {
  return /\b(?:it|this|that|there|describe|analyze|analyse|explain|image|picture|photo|artwork|illustration|scene|subject|character|background|foreground|color|colour|object|person|people|animal|sky|clothing|hat)\b/i.test(prompt);
}

function normalizeMathExpression(expression: string) {
  let normalized = expression.trim();

  const greekMap: Record<string, string> = {
    α: "\\alpha",
    β: "\\beta",
    γ: "\\gamma",
    δ: "\\delta",
    ε: "\\epsilon",
    θ: "\\theta",
    λ: "\\lambda",
    μ: "\\mu",
    π: "\\pi",
    ρ: "\\rho",
    σ: "\\sigma",
    τ: "\\tau",
    φ: "\\phi",
    χ: "\\chi",
    ψ: "\\psi",
    ω: "\\omega",
    Δ: "\\Delta",
    Θ: "\\Theta",
    Λ: "\\Lambda",
    Π: "\\Pi",
    Σ: "\\Sigma",
    Φ: "\\Phi",
    Ω: "\\Omega",
  };
  Object.entries(greekMap).forEach(([symbol, latex]) => {
    normalized = normalized.replaceAll(symbol, latex);
  });

  normalized = normalized
    .replace(/×/g, " \\times ")
    .replace(/÷/g, " \\div ")
    .replace(/±/g, " \\pm ")
    .replace(/∞/g, "\\infty")
    .replace(/°/g, "^\\circ")
    .replace(/∂/g, "\\partial")
    .replace(/∫/g, "\\int")
    .replace(/∑/g, "\\sum")
    .replace(/∏/g, "\\prod")
    .replace(/√/g, "\\sqrt")
    .replace(/≈/g, "\\approx")
    .replace(/≠/g, "\\neq")
    .replace(/≤/g, "\\leq")
    .replace(/≥/g, "\\geq")
    .replace(/→/g, "\\rightarrow")
    .replace(/∀/g, "\\forall")
    .replace(/∃/g, "\\exists")
    .replace(/∈/g, "\\in")
    .replace(/⊆/g, "\\subseteq")
    .replace(/\s*\^\s*\{/g, "^\{")
    .replace(/([0-9]+(?:\.[0-9]+)?)\s*e\s*([-+]?\d+)/gi, (_, coefficient: string, exponent: string) => `${coefficient} \\times 10^{${exponent}}`)
    .replace(/([0-9]+(?:\.[0-9]+)?)\s*×\s*10\^\{?([-+]?\d+)\}?/gi, (_, coefficient: string, exponent: string) => `${coefficient} \\times 10^{${exponent}}`);

  return normalized;
}

function renderMathExpression(expression: string, displayMode: boolean) {
  const normalizedExpression = normalizeMathExpression(expression);

  return (
    <span
      dangerouslySetInnerHTML={{
        __html: katex.renderToString(normalizedExpression, {
          displayMode,
          throwOnError: false,
          output: "htmlAndMathml",
          strict: "ignore",
        }),
      }}
    />
  );
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^\s)]+\))/g);

  return tokens.map((part, index) => {
    if (!part) return null;

    if (part.match(/^\$\$[\s\S]+?\$\$$/)) {
      return <span key={index} className="my-2 block text-center">{renderMathExpression(part.slice(2, -2), true)}</span>;
    }
    if (part.match(/^\$[^$\n]+?\$$/)) {
      return <span key={index} className="inline-block align-middle text-sky-200">{renderMathExpression(part.slice(1, -1), false)}</span>;
    }
    if (part.match(/^\\\([\s\S]+?\\\)$/)) {
      return <span key={index} className="inline-block align-middle text-sky-200">{renderMathExpression(part.slice(2, -2), false)}</span>;
    }
    if (part.match(/^\\\[[\s\S]+?\\\]$/)) {
      return <span key={index} className="my-2 block text-center">{renderMathExpression(part.slice(2, -2), true)}</span>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={index} className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[0.9em] text-emerald-200">{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
    const link = part.match(/^\[([^\]]+)\]\(([^\s)]+)\)$/);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer" className="text-sky-300 underline underline-offset-2">{link[1]}</a>;
    return <span key={index}>{part}</span>;
  });
}

function renderMathBlock(block: string, key: string): ReactNode {
  const stripped = block.replace(/^\s*\$\$\s*|\s*\$\$\s*$/g, "").replace(/^\s*\\\[\s*|\s*\\\]\s*$/g, "");
  return (
    <div key={key} className="my-3 overflow-x-auto rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-center text-sky-100">
      {renderMathExpression(stripped, true)}
    </div>
  );
}

function splitMarkdownTableRow(line: string) {
  const cells: string[] = [];
  let cell = "";
  let codeTicks = 0;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === "\\" && line[index + 1] === "|") {
      cell += "|";
      index += 1;
    } else if (character === "`") {
      let end = index + 1;
      while (line[end] === "`") end += 1;
      const tickCount = end - index;
      if (codeTicks === 0) codeTicks = tickCount;
      else if (codeTicks === tickCount) codeTicks = 0;
      cell += line.slice(index, end);
      index = end - 1;
    } else if (character === "|" && codeTicks === 0) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());

  const trimmedLine = line.trim();
  if (trimmedLine.startsWith("|") && cells[0] === "") cells.shift();
  if (trimmedLine.endsWith("|") && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

function getMarkdownTableAlignments(delimiterLine: string, columnCount: number) {
  const cells = splitMarkdownTableRow(delimiterLine);
  if (
    cells.length !== columnCount ||
    !cells.every((cell) => /^:?-{3,}:?$/.test(cell))
  ) return null;

  return cells.map((cell) => (
    cell.startsWith(":")
      ? cell.endsWith(":") ? "center" as const : "left" as const
      : cell.endsWith(":") ? "right" as const : undefined
  ));
}

function getImageDownloadFilename(imageUrl: string, index: number) {
  const mediaType = imageUrl.match(/^data:(image\/[a-z0-9.+-]+)/i)?.[1]?.toLowerCase();
  const extension = mediaType?.slice("image/".length) || "png";
  return `grod-generated-${index + 1}.${extension === "jpeg" ? "jpg" : extension}`;
}

function getImageContentType(imageUrl: string) {
  const contentType = imageUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,/i)?.[1]?.toLowerCase();
  return contentType === "image/jpeg" || contentType === "image/png" || contentType === "image/webp"
    ? contentType
    : "image/png";
}

function getImageDataSize(imageUrl: string) {
  const encoded = imageUrl.match(/^data:image\/[^;,]+;base64,([A-Za-z0-9+/]+={0,2})$/i)?.[1] || "";
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
}

function getSearchedImageFilename(image: SearchedImageResult) {
  if (image.fileName?.startsWith("parallel-image:")) {
    return image.fileName.slice("parallel-image:".length);
  }
  const slug = image.title
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 80) || "web-image";
  return `${slug}.jpg`;
}

function isSearchedImageResult(value: unknown): value is SearchedImageResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const image = value as Record<string, unknown>;
  if (
    typeof image.title !== "string" ||
    typeof image.imageUrl !== "string" ||
    typeof image.sourcePageUrl !== "string"
  ) return false;

  const isHttpUrl = (candidate: string) => {
    try {
      const url = new URL(candidate);
      return (url.protocol === "https:" || url.protocol === "http:") &&
        Boolean(url.hostname) &&
        !url.username &&
        !url.password;
    } catch {
      return false;
    }
  };
  const hasCachedImage = image.mediaId !== undefined ||
    image.fileName !== undefined ||
    image.fileSize !== undefined ||
    image.contentType !== undefined;
  if (
    hasCachedImage &&
    (
      typeof image.mediaId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(image.mediaId) ||
      typeof image.fileName !== "string" ||
      !image.fileName.startsWith("parallel-image:") ||
      typeof image.fileSize !== "number" ||
      !Number.isInteger(image.fileSize) ||
      image.fileSize < 1 ||
      image.fileSize > 512 * 1024 ||
      image.contentType !== "image/jpeg"
    )
  ) return false;
  return isHttpUrl(image.imageUrl) && isHttpUrl(image.sourcePageUrl);
}

function ResearchSiteIcon({ site }: { site: string }) {
  const [useFallbackProvider, setUseFallbackProvider] = useState(false);
  const [showInitial, setShowInitial] = useState(false);
  const hostname = site.replace(/^www\./i, "");
  const faviconUrl = useFallbackProvider
    ? `https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostname)}.ico`
    : `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`;

  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-neutral-700 text-[10px] font-semibold text-neutral-200">
      {showInitial ? (
        <span aria-hidden="true">{hostname.charAt(0).toUpperCase()}</span>
      ) : (
        <Image
          src={faviconUrl}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          unoptimized
          referrerPolicy="no-referrer"
          className="h-4 w-4"
          onError={() => {
            if (useFallbackProvider) setShowInitial(true);
            else setUseFallbackProvider(true);
          }}
        />
      )}
    </span>
  );
}

function isPendingAppAction(value: unknown): value is PendingAppAction {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const action = value as Record<string, unknown>;
  return (
    typeof action.id === "string" &&
    (
      action.type === "composio.multi_execute" ||
      action.type === "documentero.generate_document" ||
      action.type === "office_word.create_document" ||
      action.type === "office_word.edit_document" ||
      action.type === "excel.create_workbook" ||
      action.type === "excel.edit_workbook" ||
      action.type === "powerpoint.create_presentation" ||
      action.type === "powerpoint.edit_presentation"
    ) &&
    Array.isArray(action.actions) &&
    action.actions.length > 0 &&
    action.actions.every((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return false;
      const nested = item as Record<string, unknown>;
      return (
        typeof nested.toolSlug === "string" &&
        typeof nested.description === "string" &&
        Boolean(nested.arguments) &&
        typeof nested.arguments === "object" &&
        !Array.isArray(nested.arguments)
      );
    })
  );
}

async function readResearchResponse(
  response: Response,
  onSites: (sites: string[]) => void,
  onDecisionUsed: () => void,
): Promise<ChatResponsePayload> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The research response stream is unavailable.");

  const decoder = new TextDecoder();
  let buffer = "";
  let payload: ChatResponsePayload | null = null;
  const consumeEvent = (eventText: string) => {
    const data = eventText
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) return;

    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("The research response stream is invalid.");
    }
    const event = parsed as Record<string, unknown>;
    if (event.type === "sites" && Array.isArray(event.sites)) {
      onSites(event.sites.filter((site): site is string => typeof site === "string"));
    } else if (event.type === "planning") {
      onDecisionUsed();
    } else if (event.type === "complete") {
      if (typeof event.payload !== "object" || event.payload === null || Array.isArray(event.payload)) {
        throw new Error("The research response did not include a valid reply.");
      }
      payload = event.payload as ChatResponsePayload;
    } else if (event.type === "error") {
      throw new Error(typeof event.message === "string" ? event.message : "Web research failed.");
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      events.forEach(consumeEvent);
      if (done) {
        if (buffer.trim()) consumeEvent(buffer);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!payload) throw new Error("The research response ended before the reply was ready.");
  return payload;
}

function CopyCodeButton({ onCopy }: { onCopy: () => void }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeoutId = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timeoutId);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={() => {
        onCopy();
        setCopied(true);
      }}
      className="select-none rounded bg-neutral-800 px-2 py-1 text-[11px] leading-4 text-neutral-200 hover:bg-neutral-700"
      aria-label={copied ? "Code copied" : "Copy code"}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function FormattedMessage({
  content,
  onCopyCode,
  onCreateProjectZip,
  projectZipDisabled = false,
  showCodeCopy = true,
}: {
  content: string;
  onCopyCode: (code: string) => void;
  onCreateProjectZip?: (code: string) => void;
  projectZipDisabled?: boolean;
  showCodeCopy?: boolean;
}) {
  const blocks = content.split(/```([^\r\n]*)\r?\n([\s\S]*?)(?:\r?\n?```|$)/g);
  const output: ReactNode[] = [];
  let projectZipActionRendered = false;

  for (let index = 0; index < blocks.length; index += 3) {
    const text = blocks[index];
    if (text) {
      const mathSegments = text.split(/(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/g);
      mathSegments.forEach((segment, segmentIndex) => {
        if (!segment) return;

        if (segment.match(/^\$\$[\s\S]+?\$\$$/) || segment.match(/^\\\[[\s\S]+?\\\]$/)) {
          output.push(renderMathBlock(segment, `${index}-${segmentIndex}`));
          return;
        }

        const lines = segment.split("\n");
        let paragraphLines: Array<{ line: string; index: number }> = [];
        const flushParagraph = () => {
          if (!paragraphLines.length) return;
          const firstLineIndex = paragraphLines[0].index;
          output.push(
            <p key={`${index}-${segmentIndex}-paragraph-${firstLineIndex}`} className="my-2 first:mt-0 last:mb-0">
              {paragraphLines.map(({ line, index: lineIndex }, paragraphIndex) => (
                <span key={lineIndex}>
                  {renderInlineMarkdown(line)}
                  {paragraphIndex < paragraphLines.length - 1 && <br />}
                </span>
              ))}
            </p>,
          );
          paragraphLines = [];
        };

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
          const line = lines[lineIndex];
          const heading = line.match(/^(#{1,3})\s+(.+)$/);
          const bullet = line.match(/^\s*[-*]\s+(.+)$/);
          const numbered = line.match(/^\s*\d+\.\s+(.+)$/);
          const headerCells = line.includes("|") ? splitMarkdownTableRow(line) : [];
          const tableAlignments = headerCells.length > 0 && lineIndex + 1 < lines.length
            ? getMarkdownTableAlignments(lines[lineIndex + 1], headerCells.length)
            : null;
          if (!line.trim()) {
            flushParagraph();
          } else if (tableAlignments) {
            flushParagraph();
            const tableRows: string[][] = [];
            let nextLineIndex = lineIndex + 2;
            while (nextLineIndex < lines.length && lines[nextLineIndex].includes("|")) {
              const cells = splitMarkdownTableRow(lines[nextLineIndex]);
              tableRows.push(Array.from(
                { length: headerCells.length },
                (_, cellIndex) => cells[cellIndex] || "",
              ));
              nextLineIndex += 1;
            }
            output.push(
              <div key={`${index}-${segmentIndex}-table-${lineIndex}`} className="my-3 max-w-full overflow-x-auto rounded-lg border border-neutral-700">
                <table className="w-full min-w-max border-collapse text-left text-sm">
                  <thead className="bg-neutral-800/80 text-neutral-100">
                    <tr>
                      {headerCells.map((cell, cellIndex) => (
                        <th
                          key={cellIndex}
                          scope="col"
                          style={{ textAlign: tableAlignments[cellIndex] }}
                          className="border-b border-neutral-700 px-3 py-2 font-semibold"
                        >
                          {renderInlineMarkdown(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800">
                    {tableRows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="align-top even:bg-white/[0.025]">
                        {row.map((cell, cellIndex) => (
                          <td
                            key={cellIndex}
                            style={{ textAlign: tableAlignments[cellIndex] }}
                            className="max-w-sm whitespace-normal break-words px-3 py-2 text-neutral-300"
                          >
                            {renderInlineMarkdown(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>,
            );
            lineIndex = nextLineIndex - 1;
          } else if (heading) {
            flushParagraph();
            output.push(<h3 key={`${index}-${segmentIndex}-${lineIndex}`} className="mt-3 text-base font-semibold text-white">{renderInlineMarkdown(heading[2])}</h3>);
          } else if (bullet) {
            flushParagraph();
            output.push(<div key={`${index}-${segmentIndex}-${lineIndex}`} className="pl-4 before:mr-2 before:content-['•']">{renderInlineMarkdown(bullet[1])}</div>);
          } else if (numbered) {
            flushParagraph();
            output.push(<div key={`${index}-${segmentIndex}-${lineIndex}`} className="pl-4">{renderInlineMarkdown(line.trim())}</div>);
          } else {
            paragraphLines.push({ line, index: lineIndex });
          }
        }
        flushParagraph();
      });
    }
    if (index + 1 < blocks.length) {
      const language = blocks[index + 1].trim().split(/\s+/, 1)[0] || "code";
      const code = blocks[index + 2].trim();
      const showProjectZipAction = Boolean(onCreateProjectZip && !projectZipActionRendered);
      if (showProjectZipAction) projectZipActionRendered = true;
      output.push(
        <div key={`code-${index}`} className="my-3 overflow-hidden rounded-lg border border-neutral-700 bg-neutral-950">
          <div className="flex items-center justify-between border-b border-neutral-700 px-3 py-2 text-xs text-neutral-400">
            <span>{language}</span>
            <div className="flex items-center gap-2">
              {showProjectZipAction && (
                <button
                  type="button"
                  onClick={() => onCreateProjectZip?.(content)}
                  disabled={projectZipDisabled}
                  className="rounded bg-neutral-800 px-2 py-1 text-[11px] leading-4 text-neutral-200 transition hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label="Create a project ZIP from this response"
                  title="Create a project ZIP from this response"
                >
                  Create project ZIP
                </button>
              )}
              {showCodeCopy && <CopyCodeButton onCopy={() => onCopyCode(code)} />}
            </div>
          </div>
          <pre className="max-h-64 overflow-auto p-2 text-[11px] leading-5 text-emerald-100"><code>{code}</code></pre>
        </div>,
      );
    }
  }
  return output;
}

function ProgressiveResponse({
  content,
  children,
}: {
  content: string;
  children: (visibleContent: string) => ReactNode;
}) {
  const measurementRef = useRef<HTMLDivElement | null>(null);
  const [visibleContent, setVisibleContent] = useState("");

  useEffect(() => {
    const measurement = measurementRef.current;
    if (!measurement) return;

    const words = content.match(/\s*\S+\s*/g) ?? [];
    if (!words.length) {
      setVisibleContent(content);
      return;
    }

    setVisibleContent("");
    let revealedContent = "";
    let revealedWords = 0;
    const lineHeight = Number.parseFloat(window.getComputedStyle(measurement).lineHeight) || 28;
    const previousDuration = Math.ceil(measurement.scrollHeight / (lineHeight * 2)) * 400;
    const wordDelay = previousDuration / words.length;
    let timeoutId: number;

    const revealNextWord = () => {
      revealedContent += words[revealedWords];
      revealedWords += 1;
      setVisibleContent(revealedContent);
      if (revealedWords < words.length) {
        timeoutId = window.setTimeout(revealNextWord, wordDelay);
      }
    };

    timeoutId = window.setTimeout(revealNextWord, wordDelay);
    return () => window.clearTimeout(timeoutId);
  }, [content]);

  return (
    <div className="relative leading-7">
      <div
        ref={measurementRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 w-full select-none"
      >
        {children(content)}
      </div>
      <div>{children(visibleContent)}</div>
    </div>
  );
}

function NeutronStarLoader() {
  return (
    <span className="neutron-star-loader" aria-hidden="true">
      <svg className="neutron-star-loader__cube" viewBox="0 0 96 96">
        <path d="M48 8 82 27.5v41L48 88 14 68.5v-41Z M48 8v41m34-21.5L48 49 14 27.5M48 49v39" />
      </svg>
      <span className="neutron-star-loader__orbit">
        <span className="neutron-star-loader__star neutron-star-loader__star--blue" />
        <span className="neutron-star-loader__star neutron-star-loader__star--violet" />
      </span>
    </span>
  );
}

type CodeGenerationStatus = "queued" | "running";
type DecisionThinkingState = "planning" | "analysed";

function getCodeGenerationStatus(value: unknown): CodeGenerationStatus | null {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !("status" in value)) {
    return null;
  }
  return value.status === "queued" || value.status === "running" ? value.status : null;
}

function AgentThinkingTasks({
  currentTask,
  isCoding,
  thinkMode,
  codeGenerationStatus,
  decisionThinkingState,
}: {
  currentTask: number;
  isCoding: boolean;
  thinkMode: boolean;
  codeGenerationStatus?: CodeGenerationStatus;
  decisionThinkingState?: DecisionThinkingState;
}) {
  const tasks = isCoding
    ? thinkMode
      ? ["Analysing", "Thinking", "Planning", "Executing", "Analysed"]
      : ["Analysing", "Planning", "Executing", "Analysed"]
    : thinkMode
      ? ["Analysing", "Thinking", "Analysed"]
      : ["Analysing", "Analysed"];
  const task = decisionThinkingState === "planning"
    ? "Planning"
    : codeGenerationStatus === "queued"
    ? "Queued for project build"
    : codeGenerationStatus === "running"
      ? "Building in E2B"
      : decisionThinkingState === "analysed"
        ? "Analysed"
        : tasks[Math.min(currentTask, tasks.length - 1)];
  return (
    <span className="agent-thinking-tasks" aria-live="polite">
      <span key={task} className="agent-thinking-task">
        {task}
      </span>
    </span>
  );
}

export default function ChatWindow() {
  const { user, isAuthenticated, isLoading: isAuthLoading, loginWithRedirect, logout, getAccessTokenSilently } = useAppAuth();
  const isDeveloperAccount = Boolean(
    isAuthenticated &&
    user?.email_verified &&
    user.email &&
    DEFAULT_ANOMALY_REVIEWER_EMAILS.includes(user.email.trim().toLowerCase()),
  );
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content: getTellerGreeting(),
      createdAt: Date.now(),
    },
  ]);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const thinkingStatusRef = useRef<HTMLDivElement | null>(null);
  const autoScrollToThinkingHistoryRef = useRef<string | null>(null);

  const [histories, setHistories] = useState<HistoryItem[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const activeHistoryIdRef = useRef<string | null>(null);
  const anomalyReviewSignaturesRef = useRef(new Map<string, string>());
  const [modelAnomaliesByHistory, setModelAnomaliesByHistory] = useState<Record<string, ChatAnomaly[]>>({});
  const [isAnomalyAuditRunning, setIsAnomalyAuditRunning] = useState(false);
  const [anomalyAuditMessage, setAnomalyAuditMessage] = useState("");
  const historyAnomalies = useMemo(
    () => isDeveloperAccount
      ? Object.fromEntries(
          histories.flatMap((history) => {
            const anomalies = [
              ...analyzeChatAnomalies(history),
              ...(modelAnomaliesByHistory[history.id] || []),
            ].filter((anomaly, index, all) => (
              all.findIndex((other) => other.code === anomaly.code && other.detail === anomaly.detail) === index
            ));
            return anomalies.length > 0 ? [[history.id, anomalies]] : [];
          }),
        )
      : {},
    [histories, isDeveloperAccount, modelAnomaliesByHistory],
  );
  const requestModelAnomalyReview = useCallback(async (history: HistoryItem) => {
    const signature = JSON.stringify([
      history.title,
      history.messages.map((message) => [
        message.role,
        message.content,
        message.file?.name,
        message.pendingAction?.actions.map((action) => action.toolSlug),
      ]),
    ]);
    if (anomalyReviewSignaturesRef.current.get(history.id) === signature) {
      return modelAnomaliesByHistory[history.id] || [];
    }
    anomalyReviewSignaturesRef.current.set(history.id, signature);
    const token = await getAccessTokenSilently();
    const response = await fetch("/api/anomaly", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        historyId: history.id,
        title: history.title,
        localFindings: analyzeChatAnomalies(history),
        messages: history.messages.map((message) => ({
          role: message.role,
          content: message.content,
          toolNames: message.pendingAction?.actions.map((action) => action.toolSlug) || [],
        })),
      }),
    });
    if (!response.ok) throw new Error(`Anomaly model request failed (HTTP ${response.status}).`);
    const data = await response.json() as { findings?: unknown };
    if (!Array.isArray(data.findings)) throw new Error("Anomaly model returned an invalid findings list.");
    const findings = data.findings.filter(isChatAnomaly);
    setModelAnomaliesByHistory((previous) => ({ ...previous, [history.id]: findings }));
    return findings;
  }, [getAccessTokenSilently, modelAnomaliesByHistory]);
  const [unreadHistoryIds, setUnreadHistoryIds] = useState<Set<string>>(() => new Set());
  const incognitoReturnRef = useRef<{
    historyId: string | null;
    activeAgent: AgentMode;
    mapQuery: string;
    messages: Message[];
    historyVisible: boolean;
    input: string;
    selectedPromptAction: PromptAction | null;
    selectedImageTemplatePrompt: string | null;
    selectedWriteTemplatePrompt: string | null;
    pendingFile: Message["file"] | null;
  } | null>(null);
  const [isIncognito, setIsIncognito] = useState(false);
  const [activeAgent, setActiveAgent] = useState<AgentMode>("teller");
  const [activeMapQuery, setActiveMapQuery] = useState("");
  const historyHydratedRef = useRef(false);
  const agentQueryHandledRef = useRef(false);
  const pendingCodeAgentRunRef = useRef<{ anomalyId: string; prompt: string } | null>(null);

  const [input, setInput] = useState("");
  const [codeAgentAnomalyId, setCodeAgentAnomalyId] = useState<string | null>(null);
  const [selectedPromptAction, setSelectedPromptAction] = useState<PromptAction | null>(null);
  const [selectedImageTemplatePrompt, setSelectedImageTemplatePrompt] = useState<string | null>(null);
  const [selectedWriteTemplatePrompt, setSelectedWriteTemplatePrompt] = useState<string | null>(null);
  const [showImageLoginPrompt, setShowImageLoginPrompt] = useState(false);
  const resumeImageRequestAfterLoginRef = useRef(false);
  const [isFormattingToolbarExpanded, setIsFormattingToolbarExpanded] = useState(false);
  const [hasPromptSelection, setHasPromptSelection] = useState(false);
  const [isPromptTextMenuOpen, setIsPromptTextMenuOpen] = useState(false);
  const [isPromptLinkEditorOpen, setIsPromptLinkEditorOpen] = useState(false);
  const [promptLinkUrl, setPromptLinkUrl] = useState("https://");
  const [promptLinkError, setPromptLinkError] = useState("");
  const [thinkMode, setThinkMode] = useState(false);
  const [imageEditTarget, setImageEditTarget] = useState<Message | null>(null);
  const [imageEditPrompt, setImageEditPrompt] = useState("");
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const promptUndoStackRef = useRef<Array<{
    input: string;
    selectedPromptAction: PromptAction | null;
    selectedImageTemplatePrompt: string | null;
    selectedWriteTemplatePrompt: string | null;
    selectionStart: number;
    selectionEnd: number;
  }>>([]);
  const promptSelectionRef = useRef({ start: 0, end: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [isAttachmentMenuOpen, setIsAttachmentMenuOpen] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isStartingRecording, setIsStartingRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const loadingHistoryIdsRef = useRef(new Set<string>());
  const titleGenerationStartedRef = useRef(new Set<string>());
  const [loadingHistoryIds, setLoadingHistoryIds] = useState<Set<string>>(() => new Set());
  const [researchSitesByHistory, setResearchSitesByHistory] = useState<Record<string, string[]>>({});
  const generatingImageHistoryIdsRef = useRef(new Set<string>());
  const [generatingImageHistoryIds, setGeneratingImageHistoryIds] = useState<Set<string>>(() => new Set());
  const loading = activeHistoryId !== null && loadingHistoryIds.has(activeHistoryId);
  const researchSites = activeHistoryId ? researchSitesByHistory[activeHistoryId] || [] : [];
  const isGeneratingImage = activeHistoryId !== null && generatingImageHistoryIds.has(activeHistoryId);
  const [imageGenerationProgress, setImageGenerationProgress] = useState(0);
  const isThinking = loading && activeAgent === "teller" && !isGeneratingImage;
  const isShowingThinkingTasks = loading && !isGeneratingImage;
  const [thinkModeByHistory, setThinkModeByHistory] = useState<Record<string, boolean>>({});
  const activeThinkMode = thinkMode ||
    Boolean(activeHistoryId && thinkModeByHistory[activeHistoryId]);
  const thinkingTaskCount = activeAgent === "code"
    ? activeThinkMode ? 5 : 4
    : activeThinkMode ? 3 : 2;
  const [thinkingTaskIndex, setThinkingTaskIndex] = useState(0);
  const [codeGenerationStatusByHistory, setCodeGenerationStatusByHistory] =
    useState<Record<string, CodeGenerationStatus>>({});
  const [decisionThinkingByHistory, setDecisionThinkingByHistory] =
    useState<Record<string, DecisionThinkingState>>({});
  const decisionThinkingTimeoutsRef = useRef(new Map<string, number>());

  useEffect(() => {
    if (!isGeneratingImage) {
      setImageGenerationProgress(0);
      return;
    }

    setImageGenerationProgress(0);
    const progressInterval = window.setInterval(() => {
      setImageGenerationProgress((progress) => Math.min(progress + 1, 95));
    }, 400);

    return () => window.clearInterval(progressInterval);
  }, [isGeneratingImage]);

  useEffect(() => {
    if (!isShowingThinkingTasks) return;

    const taskInterval = window.setInterval(() => {
      setThinkingTaskIndex((current) => Math.min(current + 1, thinkingTaskCount - 1));
    }, 1800);

    return () => window.clearInterval(taskInterval);
  }, [isShowingThinkingTasks, thinkingTaskCount]);

  useEffect(() => () => {
    decisionThinkingTimeoutsRef.current.forEach((timeoutId) => {
      window.clearTimeout(timeoutId);
    });
    decisionThinkingTimeoutsRef.current.clear();
  }, []);

  const isRecordingRef = useRef(false);
  const isStartingRecordingRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechTranscriptRef = useRef("");
  const requestControllersRef = useRef(new Map<string, AbortController>());
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isHistoryVisible, setIsHistoryVisible] = useState(true);
  const [isExploreMenuOpen, setIsExploreMenuOpen] = useState(false);
  const [isHistorySearchOpen, setIsHistorySearchOpen] = useState(false);
  const [historySearchQuery, setHistorySearchQuery] = useState("");
  const [isImageHistoryOpen, setIsImageHistoryOpen] = useState(false);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [integrationToolkits, setIntegrationToolkits] = useState<IntegrationToolkit[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const cached = JSON.parse(window.localStorage.getItem("grope-integration-toolkits") || "[]");
      return Array.isArray(cached) ? cached as IntegrationToolkit[] : [];
    } catch {
      return [];
    }
  });
  const [isLoadingIntegrations, setIsLoadingIntegrations] = useState(false);
  const [integrationError, setIntegrationError] = useState("");
  const [integrationSearchQuery, setIntegrationSearchQuery] = useState("");
  const [integrationCategory, setIntegrationCategory] = useState<IntegrationCategory | "All">("All");
  const [connectingToolkit, setConnectingToolkit] = useState<string | null>(null);
  const [integrationRefreshKey, setIntegrationRefreshKey] = useState(0);
  const [generatedImages, setGeneratedImages] = useState<GeneratedImage[]>([]);
  const [isGeneratedImagesLoading, setIsGeneratedImagesLoading] = useState(false);
  const [generatedImagesHasMore, setGeneratedImagesHasMore] = useState(false);
  const [generatedImagesError, setGeneratedImagesError] = useState("");
  const [generatedFiles, setGeneratedFiles] = useState<GeneratedFile[]>([]);
  const [generatedFilesLoading, setGeneratedFilesLoading] = useState(false);
  const [generatedFilesHasMore, setGeneratedFilesHasMore] = useState(false);
  const [selectedHistoryPreviewKey, setSelectedHistoryPreviewKey] = useState<string | null>(null);
  const [historyFilePreviewState, setHistoryFilePreviewState] = useState<HistoryFilePreviewState | null>(null);
  const [historyPreviewAttempt, setHistoryPreviewAttempt] = useState(0);
  const historyPreviewItems = useMemo<FileHistoryPreviewItem[]>(() => [
    ...generatedImages.map((image) => ({
      key: `image:${image.id}`,
      kind: "image" as const,
      image,
    })),
    ...generatedFiles.map((file) => ({
      key: `file:${file.id}`,
      kind: "file" as const,
      file,
    })),
  ].sort((a, b) => {
    const timeDifference = new Date(
      b.kind === "image" ? b.image.createdAt : b.file.createdAt,
    ).getTime() - new Date(
      a.kind === "image" ? a.image.createdAt : a.file.createdAt,
    ).getTime();
    return timeDifference || a.key.localeCompare(b.key);
  }), [generatedFiles, generatedImages]);
  const selectedHistoryPreview = historyPreviewItems.find(
    (item) => item.key === selectedHistoryPreviewKey,
  ) || null;
  const selectedFilePreviewState = selectedHistoryPreview?.kind === "file" &&
    historyFilePreviewState?.key === selectedHistoryPreview.key
    ? historyFilePreviewState
    : null;
  const historyPreviewUnavailable = selectedHistoryPreview?.kind === "file" &&
    /\.zip$/i.test(selectedHistoryPreview.file.fileName);
  const historyPreviewLoading = selectedHistoryPreview?.kind === "file" &&
    !historyPreviewUnavailable &&
    (!selectedFilePreviewState || selectedFilePreviewState.status === "loading");
  const historyPreviewError = selectedFilePreviewState?.status === "error"
    ? selectedFilePreviewState.message
    : "";
  const historyPreviewUrl = selectedFilePreviewState?.status === "ready"
    ? selectedFilePreviewState.url
    : null;
  const generatedImageUrlsRef = useRef(new Set<string>());
  const generatedImageOffsetRef = useRef(0);
  const generatedImageLoadingRef = useRef(false);
  const generatedImageRetryResetRef = useRef(true);
  const generatedFileOffsetRef = useRef(0);
  const generatedFileLoadingRef = useRef(false);
  const [pendingFile, setPendingFile] = useState<Message["file"] | null>(null);
  const [isImageTemplateLoading, setIsImageTemplateLoading] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>("auto");
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState(false);
  const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState<number | null>(null);
  const [voiceReplyLoading, setVoiceReplyLoading] = useState<number | null>(null);
  const [voiceReplyError, setVoiceReplyError] = useState<{
    index: number;
    historyId: string | null;
    content: string;
    message: string;
  } | null>(null);
  const [voiceReplyPlayback, setVoiceReplyPlayback] = useState<{
    index: number;
    historyId: string | null;
    content: string;
    segment: string;
    audio: HTMLAudioElement;
  } | null>(null);
  const voiceReplyAudioRef = useRef<{
    index: number;
    historyId: string | null;
    content: string;
    url: string;
    audio: HTMLAudioElement;
    segments: VoiceReplySegment[];
  } | null>(null);
  const voiceReplyAudioUrlRef = useRef<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const authReady = isMounted && !isAuthLoading;
  const hasSession = authReady && isAuthenticated;
  const isPrimaryAgentSession = hasSession && activeAgent === "teller";
  const [monthlyChatCount, setMonthlyChatCount] = useState(0);
  const [profilePicture, setProfilePicture] = useState("");
  const [planName, setPlanName] = useState("Free");
  const [usageLimit, setUsageLimit] = useState(100);
  const thinkWouldExceedChatLimit = monthlyChatCount + (thinkMode ? THINK_MODE_USAGE_COST : 1) > usageLimit;
  const [, setDailyImageCount] = useState(0);
  const [, setDailyImageLimit] = useState(5);
  const [confirmingActionId, setConfirmingActionId] = useState<string | null>(null);
  const accountProfile = {
    name: user?.name || "Grod User",
    email: user?.email || "user@example.com",
    picture:
      profilePicture ||
      user?.picture ||
      "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=200&q=80",
    isAuthenticated,
  };

  function selectHistory(historyId: string | null) {
    activeHistoryIdRef.current = historyId;
    setActiveHistoryId(historyId);
    setCodeAgentAnomalyId(null);
    if (historyId) {
      setUnreadHistoryIds((current) => {
        if (!current.has(historyId)) return current;
        const next = new Set(current);
        next.delete(historyId);
        return next;
      });
    }
  }

  useEffect(() => {
    activeHistoryIdRef.current = activeHistoryId;
  }, [activeHistoryId]);

  useEffect(() => {
    const clearActiveHistoryUnread = () => {
      const historyId = activeHistoryIdRef.current;
      if (document.visibilityState !== "visible" || !historyId) return;
      setUnreadHistoryIds((current) => {
        if (!current.has(historyId)) return current;
        const next = new Set(current);
        next.delete(historyId);
        return next;
      });
    };

    document.addEventListener("visibilitychange", clearActiveHistoryUnread);
    return () => document.removeEventListener("visibilitychange", clearActiveHistoryUnread);
  }, []);

  useEffect(() => {
    const historyId = autoScrollToThinkingHistoryRef.current;
    if (!historyId) return;
    if (historyId !== activeHistoryId) {
      autoScrollToThinkingHistoryRef.current = null;
      return;
    }

    const scrollContainer = messagesScrollRef.current;
    if (!scrollContainer) return;

    let lastUserMessageIndex = -1;
    messages.forEach((message, index) => {
      if (message.role === "user") lastUserMessageIndex = index;
    });
    const hasFirstResponse = messages
      .slice(lastUserMessageIndex + 1)
      .some((message) => message.role === "assistant");

    if (hasFirstResponse || !isThinking) {
      scrollContainer.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: "smooth",
      });
    } else {
      const thinkingStatus = thinkingStatusRef.current;
      if (thinkingStatus) {
        const containerTop = scrollContainer.getBoundingClientRect().top + scrollContainer.clientTop;
        const thinkingTop = scrollContainer.scrollTop +
          thinkingStatus.getBoundingClientRect().top - containerTop;
        scrollContainer.scrollTo({
          top: Math.max(0, thinkingTop - scrollContainer.clientHeight * 0.35),
          behavior: "smooth",
        });
      }
    }
    if (hasFirstResponse) autoScrollToThinkingHistoryRef.current = null;
  }, [activeAgent, activeHistoryId, isThinking, loading, messages, researchSites.length]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const [showScrollDown, setShowScrollDown] = useState(false);

  const updateScrollDown = useCallback(() => {
    const container = messagesScrollRef.current;
    if (!container) return;
    setShowScrollDown(container.scrollHeight - container.scrollTop - container.clientHeight > 200);
  }, []);

  useEffect(() => {
    const container = messagesScrollRef.current;
    if (!container?.firstElementChild) return;
    const observer = new ResizeObserver(updateScrollDown);
    observer.observe(container);
    observer.observe(container.firstElementChild);
    return () => observer.disconnect();
  }, [activeHistoryId, isImageHistoryOpen, isToolsOpen, updateScrollDown]);

  useEffect(() => {
    if (!isAttachmentMenuOpen && !isThemeMenuOpen) return;
    const closeMenus = () => {
      setIsAttachmentMenuOpen(false);
      setIsThemeMenuOpen(false);
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-popover]")) return;
      closeMenus();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAttachmentMenuOpen, isThemeMenuOpen]);

  useEffect(() => {
    if (!authReady) return;
    const storedRequest = sessionStorage.getItem(PENDING_IMAGE_REQUEST_KEY);
    if (!storedRequest) return;

    try {
      const request: unknown = JSON.parse(storedRequest);
      if (
        typeof request !== "object" ||
        request === null ||
        !("prompt" in request) ||
        typeof request.prompt !== "string" ||
        !request.prompt.trim()
      ) {
        sessionStorage.removeItem(PENDING_IMAGE_REQUEST_KEY);
        return;
      }

      const prompt = request.prompt;
      const promptAction =
        "promptAction" in request &&
        (request.promptAction === "image" || request.promptAction === "write" || request.promptAction === "search")
          ? request.promptAction
          : null;
      const imageTemplatePrompt =
        "imageTemplatePrompt" in request && typeof request.imageTemplatePrompt === "string"
          ? request.imageTemplatePrompt
          : null;
      const restoreTimer = window.setTimeout(() => {
        setInput(prompt);
        setSelectedPromptAction(promptAction);
        setSelectedImageTemplatePrompt(imageTemplatePrompt);
        const imageTemplate = IMAGE_PROMPT_TEMPLATES.find(
          (template) => template.prompt === imageTemplatePrompt,
        );
        if (imageTemplate) void attachImageTemplate(imageTemplate);
        resumeImageRequestAfterLoginRef.current = true;
        setShowImageLoginPrompt(true);
      }, 0);
      return () => window.clearTimeout(restoreTimer);
    } catch (error) {
      console.error("Could not restore the pending image request:", error);
      sessionStorage.removeItem(PENDING_IMAGE_REQUEST_KEY);
    }
  }, [authReady]);

  useEffect(() => () => {
    voiceReplyAudioRef.current?.audio.pause();
    if (voiceReplyAudioUrlRef.current) URL.revokeObjectURL(voiceReplyAudioUrlRef.current);
  }, []);

  useEffect(() => {
    const voiceReplyAudio = voiceReplyAudioRef.current;
    if (voiceReplyAudio && voiceReplyAudio.historyId !== activeHistoryId) {
      voiceReplyAudio.audio.pause();
      URL.revokeObjectURL(voiceReplyAudio.url);
      voiceReplyAudioRef.current = null;
      voiceReplyAudioUrlRef.current = null;
      setVoiceReplyPlayback((current) => current?.audio === voiceReplyAudio.audio ? null : current);
    }
  }, [activeHistoryId]);

  useEffect(() => () => {
    generatedImageUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    generatedImageUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    resizePromptInput(promptInputRef.current);
  }, [input, isRecording, isTranscribing]);

  useEffect(() => {
    const savedTheme = localStorage.getItem("teller_theme") as Theme | null;
    if (savedTheme === "auto" || savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem("teller_theme", theme);
  }, [theme]);

  // Load only the current account's histories and monthly usage.
  useEffect(() => {
    if (isAuthLoading) return;

    historyHydratedRef.current = false;
    if (!isAuthenticated) {
      incognitoReturnRef.current = null;
      setIsIncognito(false);
    }
    try {
      selectHistory(null);
      setActiveAgent("teller");
      setActiveMapQuery("");
      setMessages([
        {
          role: "assistant",
          content: getTellerGreeting(),
          createdAt: Date.now(),
        },
      ]);
      if (!isAuthenticated) {
        const initialMessages: Message[] = [
          {
            role: "assistant",
            content: getTellerGreeting(),
            createdAt: Date.now(),
          },
        ];
        const initial: HistoryItem = {
          id: Date.now().toString(),
          title: "New chat",
          messages: initialMessages,
          updatedAt: Date.now(),
        };
        setHistories([initial]);
        selectHistory(initial.id);
        setMessages(initialMessages);
        setActiveAgent("teller");
        setActiveMapQuery("");
        setMonthlyChatCount(0);
        historyHydratedRef.current = true;
        return;
      }

      getAccessTokenSilently()
        .then(async (token) => {
          const headers = { Authorization: `Bearer ${token}` };
          const historyResponse = await fetch("/api/account/history", { headers, cache: "no-store" });
          return { historyResponse };
        })
        .then(async ({ historyResponse }) => {
          if (!historyResponse.ok) throw new Error("Could not load remote history.");
          const data = await historyResponse.json();
          if (!Array.isArray(data.history)) throw new Error("Invalid remote history.");
          const remoteHistories = data.history as HistoryItem[];
          const mainAgentHistory = remoteHistories.find(
            (history) => getHistoryAgent(history.agent) === "teller",
          );
          if (mainAgentHistory) {
            setHistories(remoteHistories);
            selectHistory(mainAgentHistory.id);
            setMessages(mainAgentHistory.messages);
            setActiveAgent("teller");
            setActiveMapQuery("");
            void generateConversationTitle(
              mainAgentHistory.id,
              mainAgentHistory.messages,
              mainAgentHistory.title,
            );
          } else {
            const initialMessages: Message[] = [
              {
                role: "assistant",
                content: getTellerGreeting(),
                createdAt: Date.now(),
              },
            ];
            const initial: HistoryItem = {
              id: Date.now().toString(),
              title: "New chat",
              messages: initialMessages,
              updatedAt: Date.now(),
            };
            setHistories([initial, ...remoteHistories]);
            selectHistory(initial.id);
            setMessages(initialMessages);
            setActiveAgent("teller");
            setActiveMapQuery("");
          }
        })
        .catch(() => {
          setHistories([]);
          selectHistory(null);
        })
        .finally(() => {
          historyHydratedRef.current = true;
        });
      // eslint-disable-next-line no-empty
    } catch (e) {}
    // The title helper's changing identity is avoided; its auth dependencies are listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getAccessTokenSilently, isAuthLoading, isAuthenticated]);

  useEffect(() => {
    if (isAuthLoading || !isAuthenticated) return;
    getAccessTokenSilently()
      .then((token) => fetch("/api/account", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      }))
      .then((response) => (response.ok ? response.json() : null))
      .then((account) => {
        if (!account) return;
        if (typeof account.picture === "string") setProfilePicture(account.picture);
        setPlanName(account.plan);
        setUsageLimit(account.usageLimit);
        if (Number.isInteger(account.imageGenerationLimit)) {
          setDailyImageLimit(account.imageGenerationLimit);
        }
        if (Number.isInteger(account.imageGenerationCount)) {
          setDailyImageCount(account.imageGenerationCount);
        }
        if (Number.isInteger(account.usageCount)) {
          setMonthlyChatCount(account.usageCount);
        }
      })
      .catch(() => undefined);
  }, [getAccessTokenSilently, isAuthLoading, isAuthenticated]);

  useEffect(() => {
    if (!isMounted || isAuthLoading || !historyHydratedRef.current || agentQueryHandledRef.current) return;
    const url = new URL(window.location.href);
    agentQueryHandledRef.current = true;
    const requestedAgent = url.searchParams.get("agent");
    const anomalyId = url.searchParams.get("anomalyId");
    if (requestedAgent === "code" || anomalyId) {
      url.searchParams.delete("agent");
      url.searchParams.delete("anomalyId");
      window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
      if (requestedAgent !== "code" || !anomalyId || !/^[a-f0-9]{64}$/i.test(anomalyId)) {
        window.setTimeout(
          () => setSpeechError("Open Code Fixer from an anomaly report in Account Settings."),
          0,
        );
        return;
      }
      void (async () => {
        try {
          const token = await getAccessTokenSilently();
          const response = await fetch(`/api/admin/anomalies?id=${encodeURIComponent(anomalyId)}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          const result = await response.json() as {
            event?: {
              id?: unknown;
              title?: unknown;
              findings?: unknown;
            };
            error?: unknown;
          };
          if (!response.ok || !result.event || result.event.id !== anomalyId) {
            throw new Error(
              typeof result.error === "string"
                ? result.error
                : "Could not load the selected anomaly report.",
            );
          }
          const findings = Array.isArray(result.event.findings)
            ? result.event.findings.flatMap((finding) => {
                if (
                  typeof finding !== "object" ||
                  finding === null ||
                  !("code" in finding) ||
                  !("detail" in finding) ||
                  typeof finding.code !== "string" ||
                  typeof finding.detail !== "string"
                ) return [];
                return [`- ${finding.code}: ${finding.detail}`];
              })
            : [];
          if (!findings.length) throw new Error("The selected report contains no findings to investigate.");

          const historyId = Date.now().toString();
          const initialMessages: Message[] = [{
            role: "assistant",
            content: getModeGreeting("code"),
            createdAt: Date.now(),
          }];
          setHistories((previous) => [{
            id: historyId,
            title: "New chat",
            agent: "code",
            messages: initialMessages,
            updatedAt: Date.now(),
          }, ...previous]);
          activeHistoryIdRef.current = historyId;
          setActiveHistoryId(historyId);
          setActiveAgent("code");
          setActiveMapQuery("");
          setMessages(initialMessages);
          setIsSidebarOpen(false);
          setIsImageHistoryOpen(false);
          setIsToolsOpen(false);
          const prompt = [
            "Investigate the source-code issue behind this anomaly report. Inspect the repository, identify the root cause, and propose the smallest safe fix. If a code change is justified, prepare it on a codefix/* branch and open a pull request targeting the base branch. Do not clear the anomaly report.",
            `Report title: ${typeof result.event.title === "string" ? result.event.title : "Untitled chat"}`,
            "Findings:",
            ...findings,
          ].join("\n\n");
          pendingCodeAgentRunRef.current = { anomalyId, prompt };
          setCodeAgentAnomalyId(anomalyId);
          setInput(prompt);
        } catch (error) {
          console.error("Could not load anomaly report for Code Fixer:", error);
          setSpeechError(error instanceof Error ? error.message : "Could not load the anomaly report.");
        }
      })();
    }
  }, [getAccessTokenSilently, histories, isAuthLoading, isDeveloperAccount, isMounted]);

  // Persist active history whenever messages change
  useEffect(() => {
    if (!activeHistoryId || isIncognito) return;
    setHistories((prev) => {
      const next = prev.slice();
      const idx = next.findIndex((h) => h.id === activeHistoryId);
      const existing = prev.find((h) => h.id === activeHistoryId);
      const updated: HistoryItem = {
        id: activeHistoryId,
        title: existing?.title || "New chat",
        agent: activeAgent,
        ...(activeMapQuery ? { mapQuery: activeMapQuery } : {}),
        ...(typeof existing?.mapEmbedUrl === "string" ? { mapEmbedUrl: existing.mapEmbedUrl } : {}),
        messages,
        updatedAt: Date.now(),
      };
      if (idx === -1) next.unshift(updated);
      else {
        next[idx] = updated;
        next.splice(idx, 1);
        next.unshift(updated);
      }
      return next;
    });
  }, [messages, activeAgent, activeMapQuery, activeHistoryId, isIncognito]);

  useEffect(() => {
    if (isIncognito || !isAuthenticated || !historyHydratedRef.current) return;
    let cancelled = false;
    getAccessTokenSilently()
      .then((token) =>
        fetch("/api/account/history", {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            history: histories.map((history) => ({
              ...history,
              messages: history.messages.map((message) => (
                {
                  ...message,
                  ...(message.imageStoragePath ? { imageUrl: undefined } : {}),
                  ...(message.videoStoragePath ? { videoUrl: undefined } : {}),
                }
              )),
            })),
          }),
        }),
      )
      .then((response) => {
        if (!response.ok && !cancelled) throw new Error("Could not save remote history.");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [getAccessTokenSilently, histories, isAuthenticated, isIncognito]);

  useEffect(() => {
    if (isAuthLoading || !isAuthenticated) return;
    let cancelled = false;
    setIsLoadingIntegrations(true);
    setIntegrationError("");
    void (async () => {
      try {
        const token = await getAccessTokenSilently();
        const response = await fetch(
          "/api/composio/toolkits",
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
          },
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load app connectors.");
        if (!Array.isArray(data.toolkits)) throw new Error("The app connector response was invalid.");
        if (!cancelled) {
          let disabledAutoInstallSlugs = new Set<string>();
          try {
            const saved = JSON.parse(window.localStorage.getItem("grope-disabled-auto-addons") || "[]");
            if (Array.isArray(saved)) disabledAutoInstallSlugs = new Set(saved.filter((slug): slug is string => typeof slug === "string"));
          } catch {
            disabledAutoInstallSlugs = new Set<string>();
          }
          setIntegrationToolkits(
            (data.toolkits as IntegrationToolkit[]).map((toolkit) => (
              disabledAutoInstallSlugs.has(toolkit.slug)
                ? { ...toolkit, autoInstalled: false }
                : toolkit
            )),
          );
          try {
            window.localStorage.setItem(
              "grope-integration-toolkits",
              JSON.stringify(data.toolkits),
            );
          } catch {
            // The tools page should still work when local storage is unavailable.
          }
        }
      } catch (error) {
        if (!cancelled) {
          setIntegrationError(
            error instanceof Error && error.name === "TimeoutError"
              ? "Loading app connectors timed out. Please try again."
              : getErrorMessage(error),
          );
        }
      } finally {
        if (!cancelled) setIsLoadingIntegrations(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [getAccessTokenSilently, integrationRefreshKey, isAuthenticated, isAuthLoading]);

  function switchMode(mode: AgentMode) {
    if (isIncognito) return;
    setIsModeMenuOpen(false);
    setIsExploreMenuOpen(false);
    if (mode !== "code") setCodeAgentAnomalyId(null);
    if (mode === activeAgent) {
      setIsSidebarOpen(false);
      return;
    }
    const modeHistory = histories.find((history) => getHistoryAgent(history.agent) === mode);
    if (!modeHistory) {
      createNewChat(mode);
      return;
    }

    selectHistory(modeHistory.id);
    setActiveAgent(mode);
    setActiveMapQuery(typeof modeHistory.mapQuery === "string" ? modeHistory.mapQuery : "");
    setMessages(modeHistory.messages);
    void generateConversationTitle(modeHistory.id, modeHistory.messages, modeHistory.title);
    setIsSidebarOpen(false);
    setIsImageHistoryOpen(false);
    setIsToolsOpen(false);
  }

  function toggleIncognito() {
    if (!hasSession || !historyHydratedRef.current || activeAgent !== "teller" || loading) return;
    if (isIncognito) {
      const previous = incognitoReturnRef.current;
      incognitoReturnRef.current = null;
      setIsIncognito(false);
      if (previous?.historyId) {
        const history = histories.find((item) => item.id === previous.historyId);
        selectHistory(previous.historyId);
        setActiveAgent(previous.activeAgent);
        setActiveMapQuery(history?.mapQuery ?? previous.mapQuery);
        setMessages(history?.messages ?? previous.messages);
        setIsHistoryVisible(previous.historyVisible);
      } else if (previous) {
        selectHistory(null);
        setActiveAgent(previous.activeAgent);
        setActiveMapQuery(previous.mapQuery);
        setMessages(previous.messages);
        setIsHistoryVisible(previous.historyVisible);
      }
      if (previous) {
        setInput(previous.input);
        setSelectedPromptAction(previous.selectedPromptAction);
        setSelectedImageTemplatePrompt(previous.selectedImageTemplatePrompt);
        setSelectedWriteTemplatePrompt(previous.selectedWriteTemplatePrompt);
        setPendingFile(previous.pendingFile);
      }
      return;
    }

    incognitoReturnRef.current = {
      historyId: activeHistoryId,
      activeAgent,
      mapQuery: activeMapQuery,
      messages,
      historyVisible: isHistoryVisible,
      input,
      selectedPromptAction,
      selectedImageTemplatePrompt,
      selectedWriteTemplatePrompt,
      pendingFile,
    };
    const temporaryHistoryId = `incognito-${Date.now()}`;
    selectHistory(temporaryHistoryId);
    setActiveAgent("teller");
    setActiveMapQuery("");
    setMessages([{
      role: "assistant",
      content: getTellerGreeting(),
      createdAt: Date.now(),
    }]);
    setInput("");
    setSelectedPromptAction(null);
    setSelectedImageTemplatePrompt(null);
    setSelectedWriteTemplatePrompt(null);
    setPendingFile(null);
    setIsHistoryVisible(false);
    setIsSidebarOpen(false);
    setIsIncognito(true);
  }

  function createNewChat(agent: AgentMode = activeAgent) {
    if (isIncognito) return;
    setCodeAgentAnomalyId(null);
    const id = Date.now().toString();
    const initialMessages: Message[] = [
      {
        role: "assistant",
        content: getModeGreeting(agent),
        createdAt: Date.now(),
      },
    ];
    const newItem: HistoryItem = {
      id,
      title: "New chat",
      agent,
      messages: initialMessages,
      updatedAt: Date.now(),
    };
    const next = [newItem, ...histories];
    setHistories(next);
    selectHistory(id);
    setActiveAgent(agent);
    setActiveMapQuery("");
    setMessages(initialMessages);
    setIsSidebarOpen(false);
    setIsImageHistoryOpen(false);
    setIsToolsOpen(false);
  }

  function openUserPanel() {
    const userPanelUrl = `${window.location.origin}/settings`;
    window.open(userPanelUrl, "_blank", "noopener,noreferrer");
  }

  function deleteHistory(id: string) {
    if (!confirm("Delete this conversation? This cannot be undone.")) return;
    setHistories((prev) => {
      const next = prev.filter((h) => h.id !== id);
      // if deleted active, switch to first or create new
      if (id === activeHistoryId) {
        const nextModeHistory = next.find((history) => (
          getHistoryAgent(history.agent) === activeAgent
        ));
        if (nextModeHistory) {
          selectHistory(nextModeHistory.id);
          setMessages(nextModeHistory.messages);
          setActiveMapQuery(typeof nextModeHistory.mapQuery === "string" ? nextModeHistory.mapQuery : "");
        } else {
          const newId = Date.now().toString();
          const initialMessages: Message[] = [{
            role: "assistant",
            content: getModeGreeting(activeAgent),
            file: null,
            createdAt: Date.now(),
          }];
          const newHist: HistoryItem = {
            id: newId,
            title: "New chat",
            agent: activeAgent,
            messages: initialMessages,
            updatedAt: Date.now(),
          };
          next.unshift(newHist);
          selectHistory(newId);
          setActiveMapQuery("");
          setMessages(initialMessages);
        }
      }
      return next;
    });
  }

  async function auditSavedHistory() {
    if (!isDeveloperAccount || isAnomalyAuditRunning) return;
    setIsAnomalyAuditRunning(true);
    setAnomalyAuditMessage(`Reviewing ${histories.length} saved chats...`);
    let findingsCount = 0;
    let failedReviews = 0;
    try {
      for (const history of histories) {
        if (!history.messages.some((message) => message.role === "user" && message.content.trim())) continue;
        try {
          const findings = await requestModelAnomalyReview(history);
          if (findings.length > 0) findingsCount += 1;
        } catch (error) {
          failedReviews += 1;
          console.error(`Could not audit chat ${history.id}:`, error);
        }
      }
      setAnomalyAuditMessage(
        `Checked ${histories.length} saved chats; found ${findingsCount} with warnings.` +
        (failedReviews > 0 ? ` ${failedReviews} review${failedReviews === 1 ? "" : "s"} failed.` : ""),
      );
    } finally {
      setIsAnomalyAuditRunning(false);
    }
  }

  function loadHistory(id: string) {
    if (isIncognito) return;
    const h = histories.find((x) => x.id === id);
    if (!h) return;
    selectHistory(id);
    setActiveAgent(getHistoryAgent(h.agent));
    setActiveMapQuery(typeof h.mapQuery === "string" ? h.mapQuery : "");
    setMessages(h.messages);
    void generateConversationTitle(h.id, h.messages, h.title);
    setIsSidebarOpen(false);
    setIsImageHistoryOpen(false);
    setIsToolsOpen(false);
  }

  const fetchAccountHistoryResource = useCallback(async (url: string, token: string) => {
    const fetchWithToken = (accessToken: string) => fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    let response = await fetchWithToken(token);
    if (response.status === 401) {
      const refreshedToken = await getAccessTokenSilently({ cacheMode: "off" });
      response = await fetchWithToken(refreshedToken);
      return { response, token: refreshedToken };
    }
    return { response, token };
  }, [getAccessTokenSilently]);

  const loadGeneratedImages = useCallback(async (reset = false) => {
    if (!hasSession || generatedImageLoadingRef.current) return;
    generatedImageLoadingRef.current = true;
    generatedImageRetryResetRef.current = reset;
    setIsGeneratedImagesLoading(true);
    setGeneratedImagesError("");

    try {
      const token = await getAccessTokenSilently();
      const offset = reset ? 0 : generatedImageOffsetRef.current;
      const { response, token: validToken } = await fetchAccountHistoryResource(
        `/api/account/images?offset=${offset}`,
        token,
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load generated images.");
      if (!Array.isArray(data.images)) throw new Error("The image history response was invalid.");

      const imagesWithBlobs = await Promise.all(
        data.images.map(async (image: { id: string; historyId: string; createdAt: string }) => {
          const { response: imageResponse } = await fetchAccountHistoryResource(
            `/api/account/images/${encodeURIComponent(image.id)}`,
            validToken,
          );
          if (!imageResponse.ok) {
            const imageError = await imageResponse.json().catch(() => null);
            throw new Error(
              imageError && typeof imageError.error === "string"
                ? imageError.error
                : `Could not load image ${image.id} (HTTP ${imageResponse.status}).`,
            );
          }
          return { ...image, blob: await imageResponse.blob() };
        }),
      );
      const loadedImages = imagesWithBlobs.map(({ blob, ...image }) => {
        const imageUrl = URL.createObjectURL(blob);
        generatedImageUrlsRef.current.add(imageUrl);
        return { ...image, imageUrl } satisfies GeneratedImage;
      });

      if (reset) {
        const retainedUrls = new Set(loadedImages.map((image) => image.imageUrl));
        generatedImageUrlsRef.current.forEach((url) => {
          if (!retainedUrls.has(url)) {
            URL.revokeObjectURL(url);
            generatedImageUrlsRef.current.delete(url);
          }
        });
        setGeneratedImages(loadedImages);
      } else {
        setGeneratedImages((previous) => [...previous, ...loadedImages]);
      }
      generatedImageOffsetRef.current = offset + data.images.length;
      setGeneratedImagesHasMore(data.hasMore === true);
      generatedImageRetryResetRef.current = false;
    } catch (error) {
      setGeneratedImagesError(getErrorMessage(error));
    } finally {
      generatedImageLoadingRef.current = false;
      setIsGeneratedImagesLoading(false);
    }
  }, [fetchAccountHistoryResource, getAccessTokenSilently, hasSession]);

  const loadGeneratedFiles = useCallback(async (reset = false) => {
    if (!hasSession || generatedFileLoadingRef.current) return;
    generatedFileLoadingRef.current = true;
    setGeneratedFilesLoading(true);
    setGeneratedImagesError("");

    try {
      const token = await getAccessTokenSilently();
      const offset = reset ? 0 : generatedFileOffsetRef.current;
      const { response } = await fetchAccountHistoryResource(
        `/api/account/files?offset=${offset}`,
        token,
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load your files.");
      if (!Array.isArray(data.files)) throw new Error("The file history response was invalid.");

      setGeneratedFiles((previous) => (
        reset ? data.files as GeneratedFile[] : [...previous, ...data.files as GeneratedFile[]]
      ));
      generatedFileOffsetRef.current = offset + data.files.length;
      setGeneratedFilesHasMore(data.hasMore === true);
    } catch (error) {
      setGeneratedImagesError(getErrorMessage(error));
    } finally {
      generatedFileLoadingRef.current = false;
      setGeneratedFilesLoading(false);
    }
  }, [fetchAccountHistoryResource, getAccessTokenSilently, hasSession]);

  useEffect(() => {
    if (!isImageHistoryOpen || isAuthLoading || !isMounted) return;
    if (!isAuthenticated) {
      setGeneratedImagesError("Log in to view your generated images.");
      return;
    }
    void loadGeneratedImages(true);
    void loadGeneratedFiles(true);
  }, [isAuthLoading, isAuthenticated, isImageHistoryOpen, isMounted, loadGeneratedFiles, loadGeneratedImages]);

  useEffect(() => {
    if (selectedHistoryPreview?.kind !== "file") return;
    if (/\.zip$/i.test(selectedHistoryPreview.file.fileName)) return;

    const controller = new AbortController();
    let previewObjectUrl: string | null = null;

    void (async () => {
      try {
        const token = await getAccessTokenSilently();
        const response = await fetch(
          `/api/account/files/${encodeURIComponent(selectedHistoryPreview.file.id)}/preview`,
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          const data = await response.json().catch(() => ({})) as { error?: unknown };
          throw new Error(typeof data.error === "string" ? data.error : "Could not preview this file.");
        }
        previewObjectUrl = URL.createObjectURL(await response.blob());
        setHistoryFilePreviewState({
          key: selectedHistoryPreview.key,
          status: "ready",
          url: previewObjectUrl,
        });
      } catch (error) {
        if (!controller.signal.aborted) {
          setHistoryFilePreviewState({
            key: selectedHistoryPreview.key,
            status: "error",
            message: getErrorMessage(error),
          });
        }
      }
    })();

    return () => {
      controller.abort();
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    };
  }, [getAccessTokenSilently, historyPreviewAttempt, selectedHistoryPreview]);

  function selectHistoryPreview(item: FileHistoryPreviewItem) {
    if (item.key === selectedHistoryPreviewKey) return;
    setSelectedHistoryPreviewKey(item.key);
    setHistoryPreviewAttempt(0);
    setHistoryFilePreviewState(item.kind === "file"
      ? { key: item.key, status: "loading" }
      : null);
  }

  function openGeneratedImageHistory() {
    setIsImageHistoryOpen(true);
    setIsToolsOpen(false);
    setIsSidebarOpen(false);
    setGeneratedImagesError("");
  }

  function openGeneratedImageEditor(image: GeneratedImage) {
    const history = histories.find((item) => item.id === image.historyId);
    if (history) loadHistory(history.id);
    else createNewChat("teller");
    void (async () => {
      try {
        const response = await fetch(image.imageUrl);
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("The saved image could not be read."));
          reader.onerror = () => reject(new Error("The saved image could not be read."));
          reader.readAsDataURL(blob);
        });
        setImageEditTarget({
          role: "assistant",
          content: "Here’s the image you asked for.",
          imageUrl: image.imageUrl,
          imageReferenceDataUrl: dataUrl,
        });
        setImageEditPrompt("");
        setIsImageHistoryOpen(false);
      } catch (error) {
        setGeneratedImagesError(getErrorMessage(error));
      }
    })();
  }

  async function downloadAccountFile(fileId: string, fileName: string) {
    const token = await getAccessTokenSilently();
    const response = await fetch(`/api/account/files/${encodeURIComponent(fileId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "Could not download this file.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async function downloadChatDocument(file: NonNullable<Message["documentFiles"]>[number]) {
    if (file.id) {
      await downloadAccountFile(file.id, file.fileName);
      return;
    }
    if (!file.dataUrl) throw new Error("This document is no longer available to download.");
    const binary = atob(file.dataUrl.split(",")[1] || "");
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.contentType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.fileName;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  async function editGeneratedOfficeFile(file: GeneratedFile) {
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch(`/api/account/files/${encodeURIComponent(file.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Could not load this file.");
      const blob = await response.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(new Error("The file could not be read."));
        reader.onerror = () => reject(new Error("The file could not be read."));
        reader.readAsDataURL(blob);
      });
      const history = histories.find((item) => item.id === file.historyId);
      if (history) loadHistory(history.id);
      else createNewChat("teller");
      setPendingFile({
        name: file.fileName,
        type: file.contentType,
        size: file.fileSize,
        dataUrl,
        ...(/\.(?:xlsx|pptx)$/i.test(file.fileName) ? { mediaId: file.id } : {}),
      });
      setInput(/\.xlsx$/i.test(file.fileName)
        ? "Edit this Excel workbook: "
        : /\.pptx$/i.test(file.fileName)
          ? "Edit this PowerPoint presentation: "
          : "Edit this Word document: ");
      setIsImageHistoryOpen(false);
      setIsSidebarOpen(false);
    } catch (error) {
      setGeneratedImagesError(getErrorMessage(error));
    }
  }

  async function deleteGeneratedImage(image: GeneratedImage) {
    if (!window.confirm("Delete this generated image from file history? This cannot be undone.")) return;
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch(`/api/account/images/${encodeURIComponent(image.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete this image.");
      setGeneratedImages((current) => current.filter((item) => item.id !== image.id));
      generatedImageUrlsRef.current.delete(image.imageUrl);
      URL.revokeObjectURL(image.imageUrl);
      setSelectedHistoryPreviewKey((current) => (
        current === `image:${image.id}` ? null : current
      ));
    } catch (error) {
      setGeneratedImagesError(getErrorMessage(error));
    }
  }

  async function deleteAccountFile(file: GeneratedFile) {
    if (!window.confirm(`Delete "${file.fileName}" from file history? This cannot be undone.`)) return;
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch(`/api/account/files/${encodeURIComponent(file.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete this file.");
      setGeneratedFiles((current) => current.filter((item) => item.id !== file.id));
      setSelectedHistoryPreviewKey((current) => (
        current === `file:${file.id}` ? null : current
      ));
    } catch (error) {
      setGeneratedImagesError(getErrorMessage(error));
    }
  }

  function openTools() {
    setIsToolsOpen(true);
    setIsImageHistoryOpen(false);
    setIsSidebarOpen(false);
  }

  function uninstallAutoInstalledToolkit(toolkit: IntegrationToolkit) {
    setIntegrationToolkits((current) => current.map((item) => (
      item.slug === toolkit.slug ? { ...item, autoInstalled: false } : item
    )));
    try {
      const saved = JSON.parse(window.localStorage.getItem("grope-disabled-auto-addons") || "[]");
      const disabled = new Set(Array.isArray(saved)
        ? saved.filter((slug): slug is string => typeof slug === "string")
        : []);
      disabled.add(toolkit.slug);
      window.localStorage.setItem("grope-disabled-auto-addons", JSON.stringify(Array.from(disabled)));
    } catch {
      window.localStorage.setItem("grope-disabled-auto-addons", JSON.stringify([toolkit.slug]));
    }
  }

  async function connectComposioToolkit(toolkit: string) {
    setConnectingToolkit(toolkit);
    setIntegrationError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/composio/connect", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ toolkit }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.redirectUrl !== "string") {
        throw new Error(data.error || "Could not start the app connection.");
      }
      window.location.assign(data.redirectUrl);
    } catch (error) {
      setIntegrationError(getErrorMessage(error));
      setConnectingToolkit(null);
    }
  }

  async function disconnectComposioToolkit(toolkit: IntegrationToolkit) {
    if (!toolkit.accountId) {
      setIntegrationError("Composio did not return an account ID for this installed app.");
      return;
    }
    setConnectingToolkit(toolkit.slug);
    setIntegrationError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/composio/disconnect", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ accountId: toolkit.accountId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not uninstall the app connector.");
      setIntegrationToolkits((current) => current.map((item) => (
        item.slug === toolkit.slug
          ? { ...item, connected: false, accountId: null }
          : item
      )));
    } catch (error) {
      setIntegrationError(getErrorMessage(error));
    } finally {
      setConnectingToolkit(null);
    }
  }

  function setHistoryLoading(historyId: string, isLoading: boolean) {
    const next = new Set(loadingHistoryIdsRef.current);
    if (isLoading) next.add(historyId);
    else next.delete(historyId);
    loadingHistoryIdsRef.current = next;
    setLoadingHistoryIds(next);
  }

  function stopActiveRequest() {
    if (!activeHistoryId) return;
    requestControllersRef.current.get(activeHistoryId)?.abort();
  }

  function setHistoryGeneratingImage(historyId: string, isGenerating: boolean) {
    const next = new Set(generatingImageHistoryIdsRef.current);
    if (isGenerating) next.add(historyId);
    else next.delete(historyId);
    generatingImageHistoryIdsRef.current = next;
    setGeneratingImageHistoryIds(next);
  }

  function markDecisionPlanning(historyId: string) {
    const existingTimeout = decisionThinkingTimeoutsRef.current.get(historyId);
    if (existingTimeout !== undefined) window.clearTimeout(existingTimeout);
    setDecisionThinkingByHistory((previous) => ({
      ...previous,
      [historyId]: "planning",
    }));
    const timeoutId = window.setTimeout(() => {
      setDecisionThinkingByHistory((previous) => ({
        ...previous,
        [historyId]: "analysed",
      }));
      decisionThinkingTimeoutsRef.current.delete(historyId);
    }, 1_200);
    decisionThinkingTimeoutsRef.current.set(historyId, timeoutId);
  }

  function clearDecisionPlanning(historyId: string) {
    const existingTimeout = decisionThinkingTimeoutsRef.current.get(historyId);
    if (existingTimeout !== undefined) {
      window.clearTimeout(existingTimeout);
      decisionThinkingTimeoutsRef.current.delete(historyId);
    }
    setDecisionThinkingByHistory((previous) => {
      if (!(historyId in previous)) return previous;
      const next = { ...previous };
      delete next[historyId];
      return next;
    });
  }

  async function generateConversationTitle(
    historyId: string,
    conversationMessages: Message[],
    existingTitleOverride?: string,
    force = false,
  ) {
    if (isIncognito) return;
    const userMessages = conversationMessages
      .filter((message) => message.role === "user" && message.content.trim())
      .slice(0, 2)
      .map((message) => ({
        ...message,
        content: getPromptActionMessageContent(message),
      }));
    if (userMessages.length === 0) return;
    const firstPromptTitle = createFallbackTitle(
      userMessages.map((message) => message.content),
    );
    const legacyPromptTitle = cleanTitleText(userMessages[0].content);
    const existingTitle = existingTitleOverride ??
      histories.find((history) => history.id === historyId)?.title;
    const isPlaceholderTitle = !existingTitle ||
      /^(?:new chat|\.{2,}|…+)$/i.test(existingTitle.trim());
    if (!force && (
      !isPlaceholderTitle &&
      existingTitle !== "New chat" &&
      existingTitle !== firstPromptTitle &&
      existingTitle !== legacyPromptTitle
    )) return;
    if (titleGenerationStartedRef.current.has(historyId)) return;
    titleGenerationStartedRef.current.add(historyId);
    setHistories((previous) => previous.map((history) => (
      history.id === historyId &&
      (
        force ||
        !history.title ||
        /^(?:new chat|\.{2,}|…+)$/i.test(history.title.trim())
      )
        ? { ...history, title: firstPromptTitle, updatedAt: Date.now() }
        : history
    )));

    try {
      const token = isAuthenticated ? await getAccessTokenSilently() : null;
      const response = await fetch("/api/title", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          messages: userMessages.map((message) => ({
            role: "user",
            content: message.content,
          })),
        }),
      });
      if (!response.ok) {
        console.error(`Could not generate conversation title (HTTP ${response.status}).`);
        titleGenerationStartedRef.current.delete(historyId);
        return;
      }

      const data = await response.json() as { title?: unknown };
      if (typeof data.title !== "string") {
        titleGenerationStartedRef.current.delete(historyId);
        return;
      }
      const title = cleanTitleText(data.title);
      if (!isValidConversationTitle(title)) {
        titleGenerationStartedRef.current.delete(historyId);
        return;
      }

      setHistories((previous) => previous.map((history) => (
        history.id === historyId
          ? { ...history, title, updatedAt: Date.now() }
          : history
      )));
      titleGenerationStartedRef.current.delete(historyId);
    } catch (error) {
      titleGenerationStartedRef.current.delete(historyId);
      console.error("Could not generate conversation title:", error);
    }
  }

  function updateHistoryMessages(
    historyId: string | null,
    nextMessages: Message[],
    updates: Partial<Pick<HistoryItem, "agent" | "mapQuery" | "mapEmbedUrl">> = {},
  ) {
    if (!historyId || isIncognito) return;
    const updatedAt = Date.now();
    setHistories((previous) => previous.map((history) => (
      history.id === historyId
        ? {
            ...history,
            ...updates,
            title: history.title || "New chat",
            messages: nextMessages,
            updatedAt,
          }
        : history
    )));
    void generateConversationTitle(historyId, nextMessages);
  }

  async function generateImageForChat(
    historyId: string,
    prompt: string,
    signal: AbortSignal,
    reference: { referenceImage?: string; referenceImageStoragePath?: string } = {},
  ): Promise<Message> {
    setHistoryGeneratingImage(historyId, true);
    const token = isAuthenticated ? await getAccessTokenSilently() : null;
    const response = await fetch("/api/images/generate", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        prompt,
        historyId,
        ...reference,
      }),
    });
    const imageData = await response.json() as {
      code?: unknown;
      error?: unknown;
      imageUrl?: unknown;
      imageStoragePath?: unknown;
      imageDescription?: unknown;
      imageGenerationCount?: unknown;
    };
    if (!response.ok) {
      if (imageData.code === "DAILY_IMAGE_LIMIT_REACHED" &&
        typeof imageData.imageGenerationCount === "number" &&
        Number.isInteger(imageData.imageGenerationCount)) {
        setDailyImageCount(imageData.imageGenerationCount);
      }
      throw new Error(
        typeof imageData.error === "string" ? imageData.error : "Image generation failed.",
      );
    }
    if (
      typeof imageData.imageUrl !== "string" ||
      !/^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/.test(imageData.imageUrl) ||
      (imageData.imageStoragePath !== undefined &&
        (typeof imageData.imageStoragePath !== "string" ||
          !/^postgres:[0-9a-f-]{36}$/i.test(imageData.imageStoragePath))) ||
      typeof imageData.imageDescription !== "string" ||
      !imageData.imageDescription.trim()
    ) {
      throw new Error("The generated image could not be verified. Please try again.");
    }
    if (
      typeof imageData.imageGenerationCount === "number" &&
      Number.isInteger(imageData.imageGenerationCount)
    ) {
      setDailyImageCount(imageData.imageGenerationCount);
    } else {
      setDailyImageCount((count) => count + 1);
    }
    setImageGenerationProgress(100);

    const generatedImage: Message = {
      role: "assistant",
      content: "Here’s the image you asked for.",
      imageUrl: imageData.imageUrl,
      ...(typeof imageData.imageStoragePath === "string"
        ? { imageStoragePath: imageData.imageStoragePath }
        : {}),
      imageDescription: imageData.imageDescription,
    };
    void loadGeneratedImages(true);
    return generatedImage;
  }

  async function generateVideoForChat(
    historyId: string,
    prompt: string,
    signal: AbortSignal,
  ): Promise<Message> {
    const token = isAuthenticated ? await getAccessTokenSilently() : null;
    const response = await fetch("/api/videos/generate", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        prompt,
        historyId,
        duration: 6,
        resolution: "1920x1080",
        fps: 24,
        generateAudio: true,
      }),
    });
    const videoData = await response.json() as {
      error?: unknown;
      videoUrl?: unknown;
      videoStoragePath?: unknown;
      videoDescription?: unknown;
    };
    if (!response.ok) {
      throw new Error(
        typeof videoData.error === "string" ? videoData.error : "Video generation failed.",
      );
    }
    if (
      typeof videoData.videoUrl !== "string" ||
      !/^data:video\/mp4;base64,[A-Za-z0-9+/]+={0,2}$/.test(videoData.videoUrl) ||
      (videoData.videoStoragePath !== undefined &&
        (typeof videoData.videoStoragePath !== "string" ||
          !/^postgres:[0-9a-f-]{36}$/i.test(videoData.videoStoragePath))) ||
      typeof videoData.videoDescription !== "string" ||
      !videoData.videoDescription.trim()
    ) {
      throw new Error("The generated video could not be verified. Please try again.");
    }
    return {
      role: "assistant",
      content: "Here’s the video you asked for.",
      videoUrl: videoData.videoUrl,
      ...(typeof videoData.videoStoragePath === "string"
        ? { videoStoragePath: videoData.videoStoragePath }
        : {}),
      videoDescription: videoData.videoDescription,
    };
  }

  async function attachImageTemplate(template: (typeof IMAGE_PROMPT_TEMPLATES)[number]) {
    setIsImageTemplateLoading(true);
    setSpeechError("");
    try {
      const response = await fetch(template.thumbnail);
      if (!response.ok) throw new Error("Could not load the selected image template.");

      const image = new window.Image();
      const objectUrl = URL.createObjectURL(await response.blob());
      try {
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error("Could not read the selected image template."));
          image.src = objectUrl;
        });

        const canvas = document.createElement("canvas");
        canvas.width = 600;
        canvas.height = 400;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare the selected image template.");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);

        const png = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error("Could not prepare the selected image template."));
          }, "image/png");
        });
        if (png.size > 3 * 1024 * 1024) {
          throw new Error("The selected image template is too large to attach.");
        }

        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("Could not read the selected image template."));
          reader.onerror = () => reject(new Error("Could not read the selected image template."));
          reader.readAsDataURL(png);
        });
        setPendingFile({
          name: `${template.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
          type: "image/png",
          size: png.size,
          dataUrl,
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch (error) {
      console.error("Could not attach the selected image template:", error);
      setSpeechError(error instanceof Error
        ? error.message
        : "Could not attach the selected image template.");
    } finally {
      setIsImageTemplateLoading(false);
    }
  }

  async function sendMessage(messageText = input, imageEditReference?: Message, sourceCode?: string) {
    if (isImageTemplateLoading) return;
    const trimmedMessage = messageText.trim();
    const submittedMessage = trimmedMessage;
    if (!submittedMessage) return;
    const requestPromptAction = sourceCode !== undefined
      ? "code"
      : selectedPromptAction ??
        (activeAgent === "teller" &&
        inferCodeIntentHeuristic(submittedMessage) === "PROJECT_ZIP"
          ? "code"
          : null);
    if (
      activeAgent === "code" &&
      !codeAgentAnomalyId &&
      !messages.some((message) => message.codeAgentAnomalyId)
    ) {
      setSpeechError("Open Code Fixer from an anomaly report in Account Settings.");
      return;
    }
    const documentIntent = inferDocumentIntent(submittedMessage);
    const explicitImageIntent = isExplicitImageGenerationRequest(submittedMessage) ||
      isImageModificationPrompt(submittedMessage);
    const explicitVideoIntent = isExplicitVideoGenerationRequest(submittedMessage);
    const requestsImageGeneration = requestPromptAction === "image" ||
      explicitImageIntent ||
      (!documentIntent && isImageGenerationPrompt(submittedMessage));
    if (authReady && !hasSession && activeAgent === "teller" &&
      (requestsImageGeneration || explicitVideoIntent)) {
      sessionStorage.setItem(PENDING_IMAGE_REQUEST_KEY, JSON.stringify({
        prompt: submittedMessage,
        promptAction: requestPromptAction,
        imageTemplatePrompt: selectedImageTemplatePrompt,
      }));
      resumeImageRequestAfterLoginRef.current = true;
      setShowImageLoginPrompt(true);
      return;
    }
    const requestFile = imageEditReference ? null : hasSession ? pendingFile : null;
    const shouldAttemptAutomaticCodeGeneration =
      sourceCode === undefined &&
      requestPromptAction === "code" &&
      activeAgent === "teller" &&
      isAuthenticated &&
      !isIncognito &&
      !requestFile;
    if (
      sourceCode === undefined &&
      monthlyChatCount >= usageLimit &&
      !getExplicitMemoryRequest(submittedMessage)
    ) return;
    const requestHistoryId = activeHistoryIdRef.current;
    if (!requestHistoryId) return;
    if (requestHistoryId && loadingHistoryIdsRef.current.has(requestHistoryId)) return;
    clearDecisionPlanning(requestHistoryId);
    const requestAgent = activeAgent;
    const automaticallyEnabledThinkMode = !thinkMode &&
      monthlyChatCount + THINK_MODE_USAGE_COST <= usageLimit &&
      shouldAutomaticallyThink(submittedMessage);
    const requestThinkMode = thinkMode || automaticallyEnabledThinkMode;
    setThinkingTaskIndex(0);
    setThinkModeByHistory((previous) => ({
      ...previous,
      [requestHistoryId]: requestThinkMode,
    }));
    const thinkUsageLimitMessage = "Think mode uses two chats per response. Turn it off or upgrade your plan to continue.";
    const requestController = new AbortController();
    let requestTimedOut = false;
    const requestWatchdogMs = sourceCode !== undefined || shouldAttemptAutomaticCodeGeneration
      ? 30 * 60 * 1000
      : 5 * 60 * 1000;
    const requestWatchdog = window.setTimeout(() => {
      requestTimedOut = true;
      setHistoryLoading(requestHistoryId, false);
      setHistoryGeneratingImage(requestHistoryId, false);
      setResearchSitesByHistory((previous) => {
        if (!(requestHistoryId in previous)) return previous;
        const next = { ...previous };
        delete next[requestHistoryId];
        return next;
      });
      requestController.abort();
    }, requestWatchdogMs);
    requestControllersRef.current.set(requestHistoryId, requestController);
    setResearchSitesByHistory((previous) => ({ ...previous, [requestHistoryId]: [] }));
    autoScrollToThinkingHistoryRef.current = requestHistoryId;
    const markUnreadIfInactive = () => {
      if (document.visibilityState === "visible" && activeHistoryIdRef.current === requestHistoryId) return;
      setUnreadHistoryIds((current) => new Set(current).add(requestHistoryId));
    };

    const userMessage: Message = {
      role: "user",
      content: submittedMessage,
      createdAt: Date.now(),
      ...(requestPromptAction ? { promptAction: requestPromptAction } : {}),
      ...(requestAgent === "code" && codeAgentAnomalyId
        ? { codeAgentAnomalyId }
        : {}),
      file: requestFile,
    };

    const updatedMessages = [...messages, userMessage];

    setMessages(updatedMessages);
    promptUndoStackRef.current = [];
    setInput("");
    setThinkingTaskIndex(0);
    setCodeAgentAnomalyId(null);
    setSelectedPromptAction(null);
    setSelectedImageTemplatePrompt(null);
    setSelectedWriteTemplatePrompt(null);
    if (requestHistoryId) {
      setHistoryLoading(requestHistoryId, true);
      updateHistoryMessages(
        requestHistoryId,
        updatedMessages,
        { agent: requestAgent },
      );
    }
    setPendingFile(null);
    setIsModeMenuOpen(false);
    const isMemoryRequest = Boolean(getExplicitMemoryRequest(userMessage.content));

    let generatedImageAssistantMessage: Message | null = null;
    const requestChatResponse = async (
      chatMessages: Message[],
      generatedImageHandled: boolean,
      askAboutGeneratedImage: boolean,
      generatedImageStoragePath?: string,
      clarifyImageIntent = false,
    ) => {
      let token = isAuthenticated ? await getAccessTokenSilently() : null;
      const requestFileIsImage = requestFile?.type.startsWith("image/") === true;
      const documentImageMessage = requestFileIsImage
        ? null
        : generatedImageAssistantMessage ||
        [...chatMessages].reverse().find((message) => (
          message.role === "assistant" && typeof message.imageStoragePath === "string"
        ));
      const documentImageStoragePath = requestFileIsImage
        ? requestFile.storagePath?.startsWith("postgres:")
          ? requestFile.storagePath
          : undefined
        : documentImageMessage?.imageStoragePath;
      const requestBody = JSON.stringify({
        agent: requestAgent,
        codeGenerationMode: sourceCode === undefined && requestPromptAction === "code",
        ...(requestAgent === "code"
          ? {
              anomalyReportId: [...chatMessages]
                .reverse()
                .find((message) => message.codeAgentAnomalyId)
                ?.codeAgentAnomalyId ?? userMessage.codeAgentAnomalyId,
            }
          : {}),
        thinkMode: requestThinkMode,
        generatedImageHandled,
        clarifyImageIntent,
        historyId: requestHistoryId,
        persistGeneratedFiles: isAuthenticated && !isIncognito,
        messages: chatMessages.map((msg, index) => {
          const isCurrentImage = msg === userMessage && msg.file?.type.startsWith("image/");
          if (msg.file) {
            return {
              role: msg.role,
              content: `${msg.content || ""}\n[Attachment: ${msg.file.name} (${msg.file.type}; ${msg.file.size} bytes)]`,
              ...(isCurrentImage && !msg.file.storagePath?.startsWith("postgres:")
                ? { imageUrl: msg.file.dataUrl }
                : {}),
              ...(msg === userMessage && documentImageStoragePath
                ? {
                    documentImageStoragePath,
                    ...(documentImageMessage?.imageDescription
                      ? { documentImageDescription: documentImageMessage.imageDescription }
                      : {}),
                  }
                : {}),
              ...(msg === userMessage && /\.docx$/i.test(msg.file.name)
                ? {
                    officeWordDocument: {
                      fileName: msg.file.name,
                      dataUrl: msg.file.dataUrl,
                    },
                  }
                : {}),
              ...(msg === userMessage && /\.xlsx$/i.test(msg.file.name)
                ? {
                    excelDocument: {
                      fileName: msg.file.name,
                      ...(msg.file.mediaId
                        ? { mediaId: msg.file.mediaId }
                        : { dataUrl: msg.file.dataUrl }),
                    },
                  }
                : {}),
              ...(msg === userMessage && /\.pptx$/i.test(msg.file.name)
                ? {
                    powerpointDocument: {
                      fileName: msg.file.name,
                      ...(msg.file.mediaId
                        ? { mediaId: msg.file.mediaId }
                        : { dataUrl: msg.file.dataUrl }),
                    },
                  }
                : {}),
            };
          }
          return {
            role: msg.role,
            content: msg.imageDescription
              ? `${msg.content}\nVisual details of the image: ${msg.imageDescription}`
              : msg.content,
            ...(msg === userMessage && documentImageStoragePath
              ? {
                  documentImageStoragePath,
                  ...(documentImageMessage?.imageDescription
                    ? { documentImageDescription: documentImageMessage.imageDescription }
                    : {}),
                }
              : {}),
            ...(askAboutGeneratedImage && index === chatMessages.length - 1
              ? { imageStoragePath: generatedImageStoragePath }
              : {}),
          };
        }),
      });
      const sendRequest = (accessToken: string | null) => fetch("/api/chat", {
        method: "POST",
        signal: requestController.signal,
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: requestBody,
      });
      let response = await sendRequest(token);
      if (response.status === 401 && isAuthenticated) {
        token = await getAccessTokenSilently({ cacheMode: "off" });
        response = await sendRequest(token);
      }

      const data = response.headers.get("content-type")?.includes("text/event-stream")
        ? await readResearchResponse(response, (sites) => {
            setResearchSitesByHistory((previous) => ({
              ...previous,
              [requestHistoryId]: sites,
            }));
          }, () => markDecisionPlanning(requestHistoryId))
        : await response.json() as ChatResponsePayload;
      if (!response.ok) throw new Error(data.error || "Grod could not complete that request.");
      return data;
    };
    const runCodeGeneration = async (automatic: boolean, projectSourceCode?: string) => {
      let token = await getAccessTokenSilently();
      const sendCodeRequest = (accessToken: string) => fetch("/api/code-generator", {
        method: "POST",
        signal: requestController.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: submittedMessage,
          agent: requestAgent,
          historyId: requestHistoryId,
          ...(automatic ? { automatic: true } : { sourceCode: projectSourceCode }),
        }),
      });
      const sendCodeStatusRequest = (jobId: string, accessToken: string) => fetch(
        `/api/code-generator?jobId=${encodeURIComponent(jobId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
          signal: requestController.signal,
        },
      );
      const sendAuthorizedCodeRequest = async (send: (accessToken: string) => Promise<Response>) => {
        let response = await send(token);
        if (response.status === 401) {
          token = await getAccessTokenSilently({ cacheMode: "off" });
          response = await send(token);
        }
        return response;
      };
      let response = await sendAuthorizedCodeRequest(sendCodeRequest);
      if (automatic && response.status !== 202) {
        const result: unknown = await response.json();
        if (
          response.ok &&
          typeof result === "object" &&
          result !== null &&
          !Array.isArray(result) &&
          "strategy" in result &&
          result.strategy === "SHOW_CODE"
        ) {
          if ("decisionUsed" in result && result.decisionUsed === true) {
            markDecisionPlanning(requestHistoryId);
          }
          return false;
        }
        const errorMessage =
          typeof result === "object" &&
          result !== null &&
          !Array.isArray(result) &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "Could not decide how to handle this code request.";
        throw new Error(errorMessage);
      }
      if (response.status === 202) {
        const queuedResult: unknown = await response.json();
        if (
          typeof queuedResult === "object" &&
          queuedResult !== null &&
          !Array.isArray(queuedResult) &&
          "decisionUsed" in queuedResult &&
          queuedResult.decisionUsed === true
        ) {
          markDecisionPlanning(requestHistoryId);
        }
        const initialStatus = getCodeGenerationStatus(queuedResult) || "queued";
        setCodeGenerationStatusByHistory((previous) => ({
          ...previous,
          [requestHistoryId]: initialStatus,
        }));
        const jobId =
          typeof queuedResult === "object" &&
          queuedResult !== null &&
          !Array.isArray(queuedResult) &&
          "jobId" in queuedResult &&
          typeof queuedResult.jobId === "string"
            ? queuedResult.jobId
            : "";
        if (!jobId) throw new Error("The project generation job was not queued correctly.");
        do {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 2_500));
          requestController.signal.throwIfAborted();
          response = await sendAuthorizedCodeRequest(
            (accessToken) => sendCodeStatusRequest(jobId, accessToken),
          );
          if (response.status === 202) {
            const statusResult: unknown = await response.json();
            const status = getCodeGenerationStatus(statusResult);
            if (status) {
              setCodeGenerationStatusByHistory((previous) => ({
                ...previous,
                [requestHistoryId]: status,
              }));
            }
          }
        } while (response.status === 202);
      }
      if (!response.ok) {
        const result: unknown = await response.json();
        const errorMessage =
          typeof result === "object" &&
          result !== null &&
          !Array.isArray(result) &&
          "error" in result &&
          typeof result.error === "string"
          ? result.error
          : "Could not generate the project.";
        throw new Error(errorMessage);
      }
      const archive = await response.blob();
      if (!archive.size) throw new Error("The generated ZIP archive was empty.");
      const fileName =
        response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/i)?.[1] ||
        "generated-project.zip";
      const fileId = response.headers.get("X-Project-File-Id");
      if (!fileId) throw new Error("The generated ZIP was not saved to File history.");
      const projectVerification = parseProjectVerificationHeader(
        response.headers.get("X-Project-Verification"),
      );
      const projectReply = decodeURIComponent(response.headers.get("X-Project-Message") || "") ||
        "Your project is ready to download.";
      const verificationSummary = projectVerification?.kind === "application" &&
        projectVerification.checks.length > 0
        ? `\n\n**Verification passed**\n${projectVerification.checks.map((check) => `- ${check} passed`).join("\n")}`
        : projectVerification?.kind === "static"
          ? "\n\n**Verification:** Static project; npm checks were not required."
          : "";
      const assistantMessage: Message = {
        role: "assistant",
        content: `${projectReply}${verificationSummary}`,
        createdAt: Date.now(),
        file: null,
        documentFiles: [{
          id: fileId,
          fileName,
          contentType: "application/zip",
          fileSize: archive.size,
          projectVerification,
        }],
      };
      const nextMessages = [...updatedMessages, assistantMessage];
      if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
      updateHistoryMessages(requestHistoryId, nextMessages, { agent: "teller" });
      markUnreadIfInactive();
      return true;
    };

    try {
      if (sourceCode !== undefined) {
        if (requestAgent !== "teller") {
          throw new Error("Project ZIP creation is available only in the primary agent.");
        }
        if (requestFile) {
          throw new Error("Project generation currently accepts text-only requests. Remove the attachment and try again.");
        }
        if (!isAuthenticated) {
          throw new Error("Sign in before generating a downloadable project.");
        }
        if (isIncognito) {
          throw new Error("Project ZIPs are saved to File history, so generation is unavailable in Incognito chats.");
        }
        await runCodeGeneration(false, sourceCode);
        return;
      }
      if (shouldAttemptAutomaticCodeGeneration && await runCodeGeneration(true)) return;

      const hasImageUpload = Boolean(requestFile?.type.startsWith("image/"));
      const currentVisualDirection = extractVisualDetails(userMessage.content);
      const previousAssistantVisualDirection = updatedMessages
        .slice(0, -1)
        .reverse()
        .find((message) => message.role === "assistant")
        ?.content;
      const previousVisualDirection = previousAssistantVisualDirection
        ? extractVisualDetails(previousAssistantVisualDirection)
        : null;
      const previousGeneratedImage = !requestFile
        ? imageEditReference || updatedMessages.slice(0, -1).reverse().find((message) => (
            message.role === "assistant" &&
            Boolean(message.imageUrl)
          ))
        : undefined;
      const shouldEditGeneratedImage = Boolean(
        previousGeneratedImage && isImageModificationPrompt(userMessage.content),
      );
      const shouldCreateImageVariation = Boolean(
        previousGeneratedImage && isImageVariationPrompt(userMessage.content),
      );
      const explicitImageIntent = isExplicitImageGenerationRequest(userMessage.content);
      const explicitVideoIntent = isExplicitVideoGenerationRequest(userMessage.content);
      const documentIntent = inferDocumentIntent(userMessage.content);
      const shouldClassifyImageIntent = !documentIntent ||
        explicitImageIntent ||
        shouldEditGeneratedImage ||
        shouldCreateImageVariation ||
        requestPromptAction === "image";
      const shouldSkipImageClassification = explicitVideoIntent;
      let classifiedImageIntent = false;
      let classifiedOtherIntent = false;
      let imageDecisionUsed = false;
      let imageIntentClassificationFailed = false;
      let classifiedVideoIntent = explicitVideoIntent;
      let classifiedVideoOtherIntent = false;
      if (
        requestAgent === "teller" &&
        isAuthenticated &&
        !explicitVideoIntent &&
        userMessage.content.length <= 4000 &&
        !requestFile
      ) {
        try {
          const token = await getAccessTokenSilently();
          const videoClassificationResponse = await fetch("/api/videos/classify", {
            method: "POST",
            signal: requestController.signal,
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              prompt: userMessage.content,
              hasReferenceImage: Boolean(previousGeneratedImage),
            }),
          });
          const videoClassificationData = await videoClassificationResponse.json().catch(() => null);
          if (
            videoClassificationResponse.ok &&
            videoClassificationData &&
            typeof videoClassificationData === "object" &&
            "isVideoGenerationIntent" in videoClassificationData &&
            typeof videoClassificationData.isVideoGenerationIntent === "boolean"
          ) {
            classifiedVideoIntent = videoClassificationData.isVideoGenerationIntent;
            classifiedVideoOtherIntent =
              "hasOtherIntent" in videoClassificationData &&
              videoClassificationData.hasOtherIntent === true;
          }
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
        }
      }
      const useImageIntentHeuristic = (
        !isAuthenticated ||
        requestAgent !== "teller" ||
        userMessage.content.length > 4000
      );
      if (requestAgent === "teller" &&
        isAuthenticated &&
        userMessage.content.length <= 4000 &&
        shouldClassifyImageIntent &&
        !shouldSkipImageClassification &&
        (!requestFile || hasImageUpload)) {
        const token = await getAccessTokenSilently();
        let classificationResponse: Response | null = null;
        try {
          classificationResponse = await fetch("/api/images/classify", {
            method: "POST",
            signal: requestController.signal,
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              prompt: userMessage.content,
              hasReferenceImage: Boolean(hasImageUpload || previousGeneratedImage),
            }),
          });
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          imageIntentClassificationFailed = true;
        }

        if (classificationResponse) {
          const classificationData: unknown = await classificationResponse.json().catch(() => null);
          if (!classificationResponse.ok) {
            const code = classificationData &&
              typeof classificationData === "object" &&
              "code" in classificationData
              ? classificationData.code
              : null;
            if (classificationResponse.status === 502 && code === "IMAGE_INTENT_CLASSIFICATION_FAILED") {
              imageIntentClassificationFailed = true;
            } else {
              const error = classificationData &&
                typeof classificationData === "object" &&
                "error" in classificationData &&
                typeof classificationData.error === "string"
                ? classificationData.error
                : "Could not classify this request.";
              throw new Error(error);
            }
          } else if (
            classificationData &&
            typeof classificationData === "object" &&
            "isImageGenerationIntent" in classificationData &&
            typeof classificationData.isImageGenerationIntent === "boolean"
          ) {
            classifiedImageIntent = classificationData.isImageGenerationIntent;
            classifiedOtherIntent = "hasOtherIntent" in classificationData &&
              classificationData.hasOtherIntent === true;
            imageDecisionUsed = "decisionUsed" in classificationData &&
              classificationData.decisionUsed === true;
            if (imageDecisionUsed) markDecisionPlanning(requestHistoryId);
          } else {
            imageIntentClassificationFailed = true;
          }
        }
      }
      const localImageIntent = Boolean(
        currentVisualDirection ||
        shouldEditGeneratedImage ||
        shouldCreateImageVariation ||
        (previousVisualDirection && isImageGenerationPrompt(userMessage.content)),
      );
      const allowImageGeneration = !documentIntent ||
        explicitImageIntent ||
        localImageIntent ||
        requestPromptAction === "image";
      const shouldGenerateVideo = hasSession &&
        (classifiedVideoIntent || explicitVideoIntent) &&
        !requestFile;
      if (shouldGenerateVideo) {
        const generatedVideoAssistantMessage = await generateVideoForChat(
          requestHistoryId,
          userMessage.content,
          requestController.signal,
        );
        if (!classifiedVideoOtherIntent) {
          const nextMessages = [...updatedMessages, generatedVideoAssistantMessage];
          if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
          updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
          markUnreadIfInactive();
          return;
        }
      }
      const shouldGenerateImage = hasSession && (requestPromptAction === "image" ||
        (allowImageGeneration && hasImageUpload
        ? explicitImageIntent ||
          isImageModificationPrompt(userMessage.content) ||
          (!imageIntentClassificationFailed && classifiedImageIntent)
        : allowImageGeneration && !requestFile && (
            explicitImageIntent ||
            localImageIntent ||
            (!imageIntentClassificationFailed && classifiedImageIntent) ||
            ((useImageIntentHeuristic || imageIntentClassificationFailed) &&
              isImageGenerationPrompt(userMessage.content))
          )));
      const shouldHandleOtherIntent = classifiedOtherIntent || (
        imageIntentClassificationFailed &&
        shouldGenerateImage &&
        /\b(?:also|and then|then|as well as|plus)\b/i.test(userMessage.content)
      );
      if (
        requestThinkMode &&
        (!shouldGenerateImage || shouldHandleOtherIntent) &&
        monthlyChatCount + THINK_MODE_USAGE_COST > usageLimit &&
        !isMemoryRequest
      ) {
        throw new Error(thinkUsageLimitMessage);
      }

      if (shouldGenerateImage) {
        if (imageDecisionUsed) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 1_500));
        }
        const imagePrompt = currentVisualDirection ||
          (shouldCreateImageVariation
            ? [
                "Create a new, distinct image based on the reference image. Follow any subject or changes specified in the user's request; otherwise preserve the reference image's subject and overall style while changing the composition.",
                previousGeneratedImage?.imageDescription
                  ? `Reference image details: ${previousGeneratedImage.imageDescription}`
                  : "",
                `User request: ${userMessage.content}`,
              ].filter(Boolean).join("\n")
            : previousVisualDirection && isImageGenerationPrompt(userMessage.content)
              ? `Create an image using this visual direction: ${previousVisualDirection}`
              : requestPromptAction === "image" && !hasImageUpload && !previousGeneratedImage
                ? getPromptActionMessageContent(userMessage)
              : userMessage.content);
        const reference = hasImageUpload
          ? { referenceImage: requestFile?.dataUrl }
          : (shouldEditGeneratedImage || shouldCreateImageVariation) && previousGeneratedImage
            ? previousGeneratedImage.imageReferenceDataUrl
              ? { referenceImage: previousGeneratedImage.imageReferenceDataUrl }
              : previousGeneratedImage.imageStoragePath?.startsWith("postgres:")
                ? { referenceImageStoragePath: previousGeneratedImage.imageStoragePath }
                : previousGeneratedImage.imageUrl
                  ? { referenceImage: previousGeneratedImage.imageUrl }
                  : {}
            : {};
        generatedImageAssistantMessage = await generateImageForChat(
          requestHistoryId,
          imagePrompt,
          requestController.signal,
          reference,
        );
        if (!shouldHandleOtherIntent) {
          const nextMessages = [...updatedMessages, generatedImageAssistantMessage];
          if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
          updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
          markUnreadIfInactive();
          return;
        }
      }

      const shouldAskAboutGeneratedImage = Boolean(
        previousGeneratedImage &&
        !shouldGenerateImage &&
        isImageReferencePrompt(userMessage.content),
      );
      let data = await requestChatResponse(
        updatedMessages,
        Boolean(generatedImageAssistantMessage),
        shouldAskAboutGeneratedImage,
        previousGeneratedImage?.imageStoragePath,
        imageIntentClassificationFailed &&
          !explicitImageIntent &&
          (
            localImageIntent ||
            IMAGE_ARTIFACT_PATTERN.test(userMessage.content) ||
            isImageGenerationPrompt(userMessage.content)
          ),
      );
      if (
        data.errorIntent === "GENERATE_IMAGE" &&
        isAuthenticated &&
        allowImageGeneration &&
        !generatedImageAssistantMessage
      ) {
        const reference = hasImageUpload
          ? { referenceImage: requestFile?.dataUrl }
          : previousGeneratedImage?.imageReferenceDataUrl
            ? { referenceImage: previousGeneratedImage.imageReferenceDataUrl }
            : previousGeneratedImage?.imageStoragePath?.startsWith("postgres:")
              ? { referenceImageStoragePath: previousGeneratedImage.imageStoragePath }
              : previousGeneratedImage?.imageUrl
                ? { referenceImage: previousGeneratedImage.imageUrl }
                : {};
        generatedImageAssistantMessage = await generateImageForChat(
          requestHistoryId,
          currentVisualDirection || userMessage.content,
          requestController.signal,
          reference,
        );
        if (!data.imageIntentHasOther) {
          const nextMessages = [...updatedMessages, generatedImageAssistantMessage];
          if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
          updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
          markUnreadIfInactive();
          return;
        }
        data = await requestChatResponse(updatedMessages, true, false);
      }

      const hasServerUsageCount = typeof data.usageCount === "number" && Number.isInteger(data.usageCount);
      if (typeof data.usageCount === "number" && Number.isInteger(data.usageCount)) {
        setMonthlyChatCount(data.usageCount);
      }

      if (data.reply) {
        if (isAuthenticated && !hasServerUsageCount && !data.memoryAction) {
          setMonthlyChatCount((count) => count + (requestThinkMode ? THINK_MODE_USAGE_COST : 1));
        }
        const assistantMessage: Message = {
          role: "assistant",
          content: generatedImageAssistantMessage
            ? `Generated the image you requested.\n\n${data.reply}`
            : data.reply,
          createdAt: Date.now(),
          file: null,
          ...(generatedImageAssistantMessage
            ? {
                imageUrl: generatedImageAssistantMessage.imageUrl,
                imageStoragePath: generatedImageAssistantMessage.imageStoragePath,
                imageDescription: generatedImageAssistantMessage.imageDescription,
              }
            : {}),
          ...(Array.isArray(data.choices)
            ? {
                choices: data.choices.filter(
                  (choice: unknown): choice is string => typeof choice === "string",
                ).slice(0, 3),
              }
            : {}),
          ...(Array.isArray(data.imageSearchResults)
            ? {
                imageSearchResults: data.imageSearchResults
                  .filter(isSearchedImageResult)
                  .slice(0, 12),
              }
            : {}),
          ...(isPendingAppAction(data.pendingAction)
            ? { pendingAction: data.pendingAction }
            : {}),
        };
        const nextMessages = [...updatedMessages, assistantMessage];
        if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
        updateHistoryMessages(requestHistoryId, nextMessages, {
          agent: "teller",
        });
        markUnreadIfInactive();
      } else {
        const nextMessages: Message[] = [
          ...updatedMessages,
          {
            ...(generatedImageAssistantMessage || {}),
            role: "assistant",
            content: generatedImageAssistantMessage
              ? "Generated the image you requested, but I could not complete the other part of your request."
              : "Sorry, something went wrong.",
            file: null,
            createdAt: Date.now(),
          },
        ];
        if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
        updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
        markUnreadIfInactive();
      }
    } catch (err) {
      if (requestController.signal.aborted) {
        if (requestTimedOut) {
          const nextMessages: Message[] = [
            ...updatedMessages,
            {
              ...(generatedImageAssistantMessage || {}),
              role: "assistant",
              content: generatedImageAssistantMessage
                ? "Generated the image you requested, but the response took too long. Please try again."
                : "The response took too long to finish. Please try again.",
              file: null,
              createdAt: Date.now(),
            },
          ];
          if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
          updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
        }
        if (generatedImageAssistantMessage && !requestTimedOut) {
          const nextMessages = [...updatedMessages, generatedImageAssistantMessage];
          if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
          updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
        }
        return;
      }
      const errorMessage = getErrorMessage(err) || "Network error. Please try again.";
      const nextMessages: Message[] = [
        ...updatedMessages,
        {
          ...(generatedImageAssistantMessage || {}),
          role: "assistant",
          content: generatedImageAssistantMessage
            ? `Generated the image you requested, but could not complete the other part: ${errorMessage}`
            : errorMessage,
          file: null,
          createdAt: Date.now(),
        },
      ];
      if (activeHistoryIdRef.current === requestHistoryId) setMessages(nextMessages);
      updateHistoryMessages(requestHistoryId, nextMessages, { agent: requestAgent });
    } finally {
      window.clearTimeout(requestWatchdog);
      setThinkModeByHistory((previous) => {
        if (!(requestHistoryId in previous)) return previous;
        const next = { ...previous };
        delete next[requestHistoryId];
        return next;
      });
      if (sourceCode !== undefined || shouldAttemptAutomaticCodeGeneration) {
        setCodeGenerationStatusByHistory((previous) => {
          if (!(requestHistoryId in previous)) return previous;
          const next = { ...previous };
          delete next[requestHistoryId];
          return next;
        });
      }
      if (requestControllersRef.current.get(requestHistoryId) === requestController) {
        requestControllersRef.current.delete(requestHistoryId);
      }
      setHistoryLoading(requestHistoryId, false);
      setHistoryGeneratingImage(requestHistoryId, false);
      setResearchSitesByHistory((previous) => {
        if (!(requestHistoryId in previous)) return previous;
        const next = { ...previous };
        delete next[requestHistoryId];
        return next;
      });
    }
  }

  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  useEffect(() => {
    const pendingRun = pendingCodeAgentRunRef.current;
    if (
      !pendingRun ||
      !hasSession ||
      activeAgent !== "code" ||
      !activeHistoryId ||
      codeAgentAnomalyId !== pendingRun.anomalyId ||
      loading
    ) return;

    pendingCodeAgentRunRef.current = null;
    void sendMessageRef.current(pendingRun.prompt);
  }, [activeAgent, activeHistoryId, codeAgentAnomalyId, hasSession, loading]);

  useEffect(() => {
    if (
      !hasSession ||
      !showImageLoginPrompt ||
      !resumeImageRequestAfterLoginRef.current ||
      !historyHydratedRef.current ||
      !activeHistoryId ||
      activeAgent !== "teller"
    ) return;

    resumeImageRequestAfterLoginRef.current = false;
    sessionStorage.removeItem(PENDING_IMAGE_REQUEST_KEY);
    setShowImageLoginPrompt(false);
    void sendMessage(input);
  }, [activeAgent, activeHistoryId, hasSession, histories, input, sendMessage, showImageLoginPrompt]);

  async function confirmPendingAppAction(messageIndex: number) {
    const action = messages[messageIndex]?.pendingAction;
    if (!action) return;
    setConfirmingActionId(action.id);
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/composio/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ actionId: action.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not complete the confirmed actions.");
      let documentFiles: ChatDocumentFile[] = [];
      if (
        (action.type === "documentero.generate_document" && Array.isArray(data.files)) ||
        action.type === "office_word.create_document" ||
        action.type === "office_word.edit_document" ||
        action.type === "excel.create_workbook" ||
        action.type === "excel.edit_workbook" ||
        action.type === "powerpoint.create_presentation" ||
        action.type === "powerpoint.edit_presentation"
      ) {
        if (!Array.isArray(data.files) || data.files.length === 0) {
          throw new Error("The generated document response was incomplete.");
        }
        documentFiles = data.files.map((value: unknown) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw new Error("The generated document response was invalid.");
          }
          const file = value as Record<string, unknown>;
          if (
            typeof file.filename !== "string" ||
            typeof file.contentType !== "string" ||
            (file.id === undefined && typeof file.base64 !== "string") ||
            (file.id !== undefined && typeof file.id !== "string")
          ) {
            throw new Error("The generated document response was invalid.");
          }
          const allowedContentType = file.contentType === "application/pdf" ||
            file.contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
            file.contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
            file.contentType === "application/vnd.openxmlformats-officedocument.presentationml.presentation";
          if (
            !allowedContentType ||
            (typeof file.base64 === "string" && !/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64))
          ) {
            throw new Error("The generated document response was invalid.");
          }
          const dataUrl = typeof file.base64 === "string"
            ? `data:${file.contentType};base64,${file.base64}`
            : undefined;
          return {
            ...(typeof file.id === "string" ? { id: file.id } : {}),
            fileName: file.filename,
            contentType: file.contentType,
            ...(!file.id && dataUrl ? { dataUrl } : {}),
          };
        });
      }
      const resultMessage = action.type === "documentero.generate_document"
        ? documentFiles.length > 0
          ? `${data.message || "Document generation completed."} ${documentFiles.map((file) => file.fileName).join(", ")}`
          : `${data.message || "Document generation completed."}${typeof data.downloadUrl === "string" ? `\n\n[Download document](${data.downloadUrl})` : ""}`
        : action.type === "office_word.create_document" ||
            action.type === "office_word.edit_document" ||
            action.type === "excel.create_workbook" ||
            action.type === "excel.edit_workbook" ||
            action.type === "powerpoint.create_presentation" ||
            action.type === "powerpoint.edit_presentation"
          ? `${data.message || "The files were created."} ${documentFiles.map((file) => file.fileName).join(", ")}`
        : `${data.message || "Connected-app actions executed."}${typeof data.result === "string" ? `\n\n\`\`\`json\n${data.result}\n\`\`\`` : ""}`;
      const resultAssistantMessage: Message = {
        role: "assistant",
        content: resultMessage,
        createdAt: Date.now(),
        ...(documentFiles.length > 0 ? { documentFiles } : {}),
      };
      setMessages((current) => current.flatMap((message) => (
        message.pendingAction?.id === action.id
          ? [{ ...message, pendingAction: undefined }, resultAssistantMessage]
          : [message]
      )));
      if (activeHistoryId) {
        setHistories((previous) => previous.map((history) => (
          history.id === activeHistoryId
            ? {
                ...history,
                messages: history.messages.flatMap((message) => (
                  message.pendingAction?.id === action.id
                    ? [{ ...message, pendingAction: undefined }, resultAssistantMessage]
                    : [message]
                )),
                updatedAt: Date.now(),
              }
            : history
        )));
      }
    } catch (error) {
      const resultAssistantMessage: Message = {
        role: "assistant",
        content: `The confirmed action could not be completed: ${getErrorMessage(error)}`,
        createdAt: Date.now(),
      };
      setMessages((current) => current.flatMap((message) => (
        message.pendingAction?.id === action.id
          ? [{ ...message, pendingAction: undefined }, resultAssistantMessage]
          : [message]
      )));
      if (activeHistoryId) {
        setHistories((previous) => previous.map((history) => (
          history.id === activeHistoryId
            ? {
                ...history,
                messages: history.messages.flatMap((message) => (
                  message.pendingAction?.id === action.id
                    ? [{ ...message, pendingAction: undefined }, resultAssistantMessage]
                    : [message]
                )),
                updatedAt: Date.now(),
              }
            : history
        )));
      }
    } finally {
      setConfirmingActionId(null);
    }
  }

  function confirmPendingAction(messageIndex: number) {
    void confirmPendingAppAction(messageIndex);
  }

  async function startVoiceInput() {
    if (!hasSession) return;
    if (isRecordingRef.current || isStartingRecordingRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setSpeechError("Voice recording is not supported in this browser.");
      return;
    }

    const typedPrefix = input.trim();
    isStartingRecordingRef.current = true;
    setIsStartingRecording(true);
    speechTranscriptRef.current = "";
    setSpeechError("");

    let stream: MediaStream | null = null;
    try {
      const activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream = activeStream;

      const supportedMimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
      const recorder = new MediaRecorder(activeStream, supportedMimeType ? { mimeType: supportedMimeType } : undefined);
      const context = new AudioContext();
      await context.resume();
      const source = context.createMediaStreamSource(activeStream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (event) => {
        chunks.push(event.inputBuffer.getChannelData(0).slice());
        event.outputBuffer.getChannelData(0).fill(0);
      };
      source.connect(processor);
      processor.connect(context.destination);
      mediaRecorderRef.current = recorder;
      audioStreamRef.current = activeStream;

      const speechWindow = window as SpeechRecognitionWindow;
      const SpeechRecognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
      if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = navigator.language;
        recognition.onresult = (event) => {
          let transcript = "";
          for (let index = 0; index < event.results.length; index += 1) {
            transcript += event.results[index][0].transcript;
          }
          speechTranscriptRef.current = transcript.trim();
        };
        recognition.onerror = () => {
          setSpeechError("Live captions are unavailable; the recording will still be transcribed.");
        };
        speechRecognitionRef.current = recognition;
        try {
          recognition.start();
        } catch {
          speechRecognitionRef.current = null;
          setSpeechError("Live captions are unavailable; the recording will still be transcribed when you stop.");
        }
      } else {
        setSpeechError("Live captions are unavailable; the recording will still be transcribed when you stop.");
      }

      recorder.onstop = async () => {
        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        await context.close();
        activeStream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
        audioStreamRef.current = null;
        speechRecognitionRef.current = null;
        isRecordingRef.current = false;
        setIsRecording(false);

        if (!chunks.length) {
          setIsTranscribing(false);
          setSpeechError("No audio was recorded. Tap the microphone and speak before stopping the recording.");
          return;
        }

        setIsTranscribing(true);
        try {
          const wavRecording = encodeAudioChunksToWav(chunks, context.sampleRate);
          const token = await getAccessTokenSilently();
          const formData = new FormData();
          formData.append("audio", wavRecording, "speech.wav");
          const response = await fetch("/api/transcribe", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Transcription failed.");

          const transcription = typeof result.transcription === "string" ? result.transcription.trim() : "";
          if (!transcription) throw new Error("No speech was detected. Try speaking again.");
          const prompt = [typedPrefix, transcription].filter(Boolean).join(" ");
          setSpeechError("");
          setIsTranscribing(false);
          void sendMessage(prompt);
        } catch (error) {
          setIsTranscribing(false);
          const liveTranscript = speechTranscriptRef.current.trim();
          if (liveTranscript) {
            setSpeechError("");
            void sendMessage([typedPrefix, liveTranscript].filter(Boolean).join(" "));
          } else {
            setInput(typedPrefix);
            setSpeechError(getErrorMessage(error));
          }
        }
      };

      recorder.start();
      isRecordingRef.current = true;
      isStartingRecordingRef.current = false;
      setIsStartingRecording(false);
      setIsRecording(true);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      isStartingRecordingRef.current = false;
      setIsStartingRecording(false);
      isRecordingRef.current = false;
      setIsRecording(false);
      setSpeechError(error instanceof Error && error.name === "NotAllowedError"
        ? "Allow microphone access to use voice input."
        : "Could not start voice recording. Please try again.");
    }
  }

  function toggleVoiceInput() {
    if (isRecordingRef.current && mediaRecorderRef.current?.state === "recording") {
      isRecordingRef.current = false;
      setIsRecording(false);
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        speechRecognitionRef.current = null;
      }
      mediaRecorderRef.current.stop();
      return;
    }
    if (!hasSession || loading || isTranscribing) return;
    void startVoiceInput();
  }

  async function copyText(text: string, index: number) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setSpeechError("Could not copy to the clipboard.");
      return;
    }
    setCopiedMessage(index);
    window.setTimeout(() => setCopiedMessage((current) => current === index ? null : current), 1400);
  }

  async function generateVoiceReply(content: string, index: number) {
    const existingAudio = voiceReplyAudioRef.current;
    if (
      existingAudio?.index === index &&
      existingAudio.historyId === activeHistoryId &&
      existingAudio.content === content
    ) {
      setVoiceReplyError(null);
      setVoiceReplyPlayback({
        index,
        historyId: activeHistoryId,
        content,
        segment: getCurrentVoiceReplySegment(existingAudio.audio, existingAudio.segments),
        audio: existingAudio.audio,
      });
      try {
        await existingAudio.audio.play();
      } catch {
        setVoiceReplyPlayback((current) => current?.audio === existingAudio.audio ? null : current);
        setVoiceReplyError({
          index,
          historyId: activeHistoryId,
          content,
          message: "Your browser blocked automatic audio playback. Click Listen to try again.",
        });
      }
      return;
    }

    setVoiceReplyLoading(index);
    setVoiceReplyError(null);
    const requestedHistoryId = activeHistoryId;
    try {
      const token = isAuthenticated ? await getAccessTokenSilently() : null;
      const response = await fetch("/api/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ text: content }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Voice generation failed.");
      }

      const audioBlob = await response.blob();
      if (requestedHistoryId !== activeHistoryId) return;
      voiceReplyAudioRef.current?.audio.pause();
      if (voiceReplyAudioUrlRef.current) URL.revokeObjectURL(voiceReplyAudioUrlRef.current);
      const url = URL.createObjectURL(audioBlob);
      voiceReplyAudioUrlRef.current = url;
      const audio = new Audio(url);
      const segmentDurations = (response.headers.get("X-TTS-Segment-Durations") || "")
        .split(",")
        .map(Number)
        .filter((duration) => Number.isFinite(duration) && duration > 0);
      const segments = getVoiceReplySegments(content, segmentDurations);
      voiceReplyAudioRef.current = { index, historyId: requestedHistoryId, content, url, audio, segments };
      const updateCurrentSegment = () => {
        setVoiceReplyPlayback({
          index,
          historyId: requestedHistoryId,
          content,
          segment: getCurrentVoiceReplySegment(audio, segments),
          audio,
        });
      };
      audio.addEventListener("timeupdate", updateCurrentSegment);
      audio.addEventListener("loadedmetadata", updateCurrentSegment);
      audio.addEventListener("play", updateCurrentSegment);
      audio.addEventListener("ended", () => {
        setVoiceReplyPlayback((current) => current?.audio === audio ? null : current);
      });
      audio.addEventListener("pause", () => {
        setVoiceReplyPlayback((current) => current?.audio === audio ? null : current);
      });
      updateCurrentSegment();
      await audio.play();
    } catch (error) {
      setVoiceReplyPlayback((current) => current?.index === index &&
        current.historyId === requestedHistoryId &&
        current.content === content
        ? null
        : current);
      setVoiceReplyError({
        index,
        historyId: requestedHistoryId,
        content,
        message: getErrorMessage(error),
      });
    } finally {
      setVoiceReplyLoading(null);
    }
  }

  function editMessage(message: Message, index: number) {
    const editedMessages = messages.slice(0, index);
    setMessages(editedMessages);
    if (activeHistoryId) {
      setHistories((previous) => previous.map((history) => (
        history.id === activeHistoryId
          ? { ...history, messages: editedMessages, updatedAt: Date.now() }
          : history
      )));
    }
    setInput(message.content);
    setSelectedPromptAction(message.promptAction ?? null);
    setSelectedImageTemplatePrompt(null);
    setSelectedWriteTemplatePrompt(null);
    promptUndoStackRef.current = [];
    setPendingFile(message.file || null);
    window.setTimeout(() => promptInputRef.current?.focus(), 0);
  }

  async function submitImageEdit() {
    if (!imageEditTarget || !imageEditPrompt.trim() || monthlyChatCount >= usageLimit) return;
    const target = imageEditTarget;
    const prompt = `Edit this image: ${imageEditPrompt.trim()}`;
    setImageEditTarget(null);
    setImageEditPrompt("");
    await sendMessage(prompt, target);
  }

  function handleFileSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (file.type.startsWith("image/")) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        setSpeechError("Upload a JPEG, PNG, or WebP image.");
        event.currentTarget.value = "";
        return;
      }
      if (file.size > 3 * 1024 * 1024) {
        setSpeechError("Keep uploaded images under 3 MB.");
        event.currentTarget.value = "";
        return;
      }
    }
    const isWordDocument = /\.docx$/i.test(file.name);
    const isExcelWorkbook = /\.xlsx$/i.test(file.name);
    const isPowerPointPresentation = /\.pptx$/i.test(file.name);
    if ((isWordDocument || isExcelWorkbook || isPowerPointPresentation) && file.size > 4 * 1024 * 1024) {
      setSpeechError("Keep Word, Excel, and PowerPoint documents under 4 MB.");
      event.currentTarget.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== "string") {
        setSpeechError("The selected file could not be read.");
        return;
      }
      const type = isWordDocument
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : isExcelWorkbook
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : isPowerPointPresentation
            ? "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            : file.type;
      const normalizedDataUrl = isWordDocument || isExcelWorkbook || isPowerPointPresentation
        ? `data:${type};base64,${dataUrl.split(",")[1] || ""}`
        : dataUrl;
      setPendingFile({ name: file.name, type, size: file.size, dataUrl: normalizedDataUrl });
      setSpeechError("");
    };
    reader.onerror = () => setSpeechError("The selected file could not be read.");
    reader.readAsDataURL(file);
    event.currentTarget.value = "";
    setIsAttachmentMenuOpen(false);
  }

  const modeHistories = histories.filter((history) => getHistoryAgent(history.agent) === activeAgent);
  const activeAgentName = activeAgent === "maps"
    ? "CyberMaps"
    : activeAgent === "monday"
      ? "monday.com"
      : activeAgent === "code"
        ? "Code Fixer"
        : "Grod";
  const normalizedHistorySearchQuery = historySearchQuery.trim().toLocaleLowerCase();
  const matchingModeHistories = modeHistories.filter((history) => (
    !normalizedHistorySearchQuery ||
    history.title.toLocaleLowerCase().includes(normalizedHistorySearchQuery) ||
    history.messages.some((message) => message.content.toLocaleLowerCase().includes(normalizedHistorySearchQuery))
  ));
  const visibleModeHistories = normalizedHistorySearchQuery
    ? matchingModeHistories
    : matchingModeHistories.slice(0, 6);
  const latestAssistantMessageIndex = messages.reduce(
    (latestIndex, message, index) => message.role === "assistant" ? index : latestIndex,
    -1,
  );
  const latestUserMessageIndex = messages.reduce(
    (latestIndex, message, index) => message.role === "user" ? index : latestIndex,
    -1,
  );
  const isMainAgentWelcome = activeAgent === "teller" &&
    messages.every((message) => message.role !== "user");
  const shouldHideWelcomeGreeting = messages.some((message) => message.role === "user") &&
    messages[0]?.role === "assistant" &&
    messages[0].content === getTellerGreeting();
  const selectedPrompt = PROMPT_SUGGESTIONS.find(
    (prompt) => prompt.action === selectedPromptAction,
  );

  function rememberPromptSelection(textarea = promptInputRef.current) {
    if (!textarea) return;
    const selection = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    };
    promptSelectionRef.current = selection;
    const hasSelection = selection.start < selection.end;
    setHasPromptSelection(hasSelection);
    if (hasSelection) {
      setIsFormattingToolbarExpanded(true);
    } else {
      setIsFormattingToolbarExpanded(false);
      setIsPromptTextMenuOpen(false);
      setIsPromptLinkEditorOpen(false);
    }
  }

  function recordPromptUndo() {
    const selection = promptSelectionRef.current;
    promptUndoStackRef.current.push({
      input,
      selectedPromptAction,
      selectedImageTemplatePrompt,
      selectedWriteTemplatePrompt,
      selectionStart: selection.start,
      selectionEnd: selection.end,
    });
  }

  function updatePromptInput(nextInput: string) {
    recordPromptUndo();
    setInput(nextInput);
  }

  function undoPromptEdit() {
    const previous = promptUndoStackRef.current.pop();
    if (!previous) return;
    setInput(previous.input);
    setSelectedPromptAction(previous.selectedPromptAction);
    setSelectedImageTemplatePrompt(previous.selectedImageTemplatePrompt);
    setSelectedWriteTemplatePrompt(previous.selectedWriteTemplatePrompt);
    promptSelectionRef.current = {
      start: previous.selectionStart,
      end: previous.selectionEnd,
    };
    setHasPromptSelection(previous.selectionStart < previous.selectionEnd);
    requestAnimationFrame(() => {
      const textarea = promptInputRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(
        Math.min(previous.selectionStart, previous.input.length),
        Math.min(previous.selectionEnd, previous.input.length),
      );
    });
  }

  function replacePromptSelection(
    replacement: string,
    selectionStart: number,
    selectionEnd: number,
  ) {
    const textarea = promptInputRef.current;
    const { start, end } = promptSelectionRef.current;
    if (!textarea || start === end) return;
    const nextInput = `${input.slice(0, start)}${replacement}${input.slice(end)}`;
    updatePromptInput(nextInput);
    promptSelectionRef.current = { start: selectionStart, end: selectionEnd };
    setHasPromptSelection(selectionStart < selectionEnd);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selectionStart, selectionEnd);
    });
  }

  function wrapSelectedPromptText(before: string, after = before) {
    const { start, end } = promptSelectionRef.current;
    if (start === end) return;
    const selectedText = input.slice(start, end);
    replacePromptSelection(
      `${before}${selectedText}${after}`,
      start + before.length,
      start + before.length + selectedText.length,
    );
  }

  function formatSelectedPromptLines(format: "paragraph" | "numbered" | "bulleted") {
    const { start, end } = promptSelectionRef.current;
    if (start === end) return;
    const selectedText = input.slice(start, end);
    const lines = selectedText.split("\n").map((line) => (
      line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    ));
    let numberedItem = 0;
    const formattedLines = lines.map((line) => {
      if (!line.trim() || format === "paragraph") return line;
      if (format === "numbered") numberedItem += 1;
      return `${format === "numbered" ? `${numberedItem}.` : "-"} ${line}`;
    });
    const replacement = formattedLines.join("\n");
    replacePromptSelection(replacement, start, start + replacement.length);
    setIsPromptTextMenuOpen(false);
  }

  function applyPromptLink() {
    const { start, end } = promptSelectionRef.current;
    if (start === end) return;
    let url: URL;
    try {
      url = new URL(promptLinkUrl.trim());
    } catch {
      setPromptLinkError("Enter a complete link beginning with https://.");
      return;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      setPromptLinkError("Only http and https links are supported.");
      return;
    }
    const selectedText = input.slice(start, end);
    const markdownLink = `[${selectedText}](${url.toString()})`;
    replacePromptSelection(markdownLink, start + 1, start + 1 + selectedText.length);
    setPromptLinkError("");
    setIsPromptLinkEditorOpen(false);
    setPromptLinkUrl("https://");
  }

  return (
    <div data-theme={theme} className="chat-viewport flex min-h-0 min-w-0 select-none overflow-hidden bg-neutral-900 text-white">
      <aside className={`fixed inset-y-0 left-0 z-40 w-72 transform border-r border-neutral-800 bg-neutral-900 p-4 transition-[transform,box-shadow,border-color,visibility] duration-300 ease-out hover:border-sky-400/20 hover:shadow-[4px_0_24px_rgba(56,189,248,0.08)] md:static md:translate-x-0 ${isHistoryVisible ? 'md:block' : 'md:hidden'} ${isSidebarOpen ? "translate-x-0" : "-translate-x-full max-md:invisible md:translate-x-0"}`}>
        <div className="flex h-full flex-col">
          <div className="mb-4">
            <div className="mb-2 flex h-10 items-center justify-between">
              <span className="px-1 text-xl font-bold tracking-tight text-white">Grod</span>
              <div className="flex items-center gap-1">
                <button className="flex h-9 w-9 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white md:hidden" onClick={() => setIsSidebarOpen(false)} aria-label="Close sidebar" title="Close sidebar">
                  <PanelLeftClose size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="hidden h-9 w-9 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white md:inline-flex"
                  onClick={() => setIsHistoryVisible(false)}
                  aria-label="Hide chat history"
                  title="Hide chat history"
                >
                  <PanelLeftClose size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => switchMode("teller")}
                aria-current={activeAgent === "teller" ? "page" : undefined}
                className={`chat-sidebar-page-button flex w-full items-center gap-2 rounded-lg px-4 py-2 text-left font-medium transition hover:bg-neutral-800 ${
                  activeAgent === "teller" ? "bg-neutral-800 text-white" : "text-neutral-300"
                }`}
              >
                <Orbit size={18} strokeWidth={1.8} aria-hidden="true" />
                <span className="flex-1">Main agent</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsHistorySearchOpen((open) => !open);
                  setHistorySearchQuery("");
                }}
                aria-label={isHistorySearchOpen ? "Close chat history search" : "Search chat history"}
                aria-expanded={isHistorySearchOpen}
                aria-controls="chat-history-search"
                className={`chat-sidebar-page-button flex w-full items-center gap-2 rounded-lg px-4 py-2 text-left font-medium transition hover:bg-neutral-800 ${
                  isHistorySearchOpen ? "bg-neutral-800 text-white" : "text-neutral-300"
                }`}
              >
                <Search size={18} aria-hidden="true" />
                Search chats
              </button>
              <button
                type="button"
                onClick={openGeneratedImageHistory}
                aria-current={isImageHistoryOpen ? "page" : undefined}
                className={`chat-sidebar-page-button flex w-full items-center gap-2 rounded-lg px-4 py-2 text-left font-medium transition hover:bg-neutral-800 ${
                  isImageHistoryOpen ? "bg-neutral-800 text-white" : "text-neutral-300"
                }`}
              >
                <Images size={18} aria-hidden="true" />
                File history
              </button>
              <button
                type="button"
                onClick={openTools}
                aria-current={isToolsOpen ? "page" : undefined}
                className={`chat-sidebar-page-button flex w-full items-center gap-2 rounded-lg px-4 py-2 text-left font-medium transition hover:bg-neutral-800 ${
                  isToolsOpen ? "bg-neutral-800 text-white" : "text-neutral-300"
                }`}
              >
                <Wrench size={18} aria-hidden="true" />
                Tools
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsExploreMenuOpen((open) => !open)}
                  aria-expanded={isExploreMenuOpen}
                  aria-haspopup="menu"
                  aria-controls="explore-agent-menu"
                  className={`chat-sidebar-page-button flex w-full items-center gap-2 rounded-lg px-4 py-2 text-left font-medium transition hover:bg-neutral-800 ${
                    isExploreMenuOpen ? "bg-neutral-800 text-white" : "text-neutral-300"
                  }`}
                >
                  <LayoutGrid size={18} aria-hidden="true" />
                  <span className="flex-1">Explore</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
                {isExploreMenuOpen && (
                  <div
                    id="explore-agent-menu"
                    role="menu"
                    aria-label="Explore"
                    className="fixed right-2 top-1/4 z-50 w-max max-w-[calc(100vw-1rem)] rounded-xl border border-neutral-700 bg-neutral-900 p-1 shadow-xl md:absolute md:left-full md:right-auto md:top-0 md:ml-2"
                  >
                    {([
                      {
                        mode: "maps",
                        label: "CyberMaps",
                        description: "Google Maps agent",
                        Icon: MapPin,
                        iconUrl: null,
                        iconClassName: "bg-sky-500/10 text-sky-300",
                      },
                      {
                        mode: "monday",
                        label: "monday.com",
                        description: "Monday.com agent",
                        Icon: null,
                        iconUrl: "https://www.google.com/s2/favicons?domain=monday.com&sz=128",
                        iconClassName: "bg-violet-500/10 text-violet-300",
                      },
                    ] as const).map(({ mode, label, description, Icon, iconUrl, iconClassName }) => (
                      <button
                        key={mode}
                        type="button"
                        role="menuitem"
                        onClick={() => switchMode(mode)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
                      >
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconClassName}`}>
                          {Icon ? (
                            <Icon size={16} aria-hidden="true" />
                          ) : (
                            <img
                              src={iconUrl ?? ""}
                              alt=""
                              aria-hidden="true"
                              className="h-5 w-5 object-contain"
                              loading="lazy"
                            />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-neutral-100">{label}</span>
                          <span className="block text-xs text-neutral-400">{description}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {/* file attach control moved to the input area (left of prompt) */}

          </div>

          <div className="min-h-0 flex-1 overflow-hidden space-y-5 text-sm text-neutral-400">
            <section aria-labelledby="chat-history-heading" className="flex h-full flex-col">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 id="chat-history-heading" className="text-[10px] font-semibold uppercase tracking-[0.16em] text-neutral-500">Chat history</h2>
              </div>
              {isHistorySearchOpen && (
                <input
                  id="chat-history-search"
                  type="search"
                  value={historySearchQuery}
                  onChange={(event) => setHistorySearchQuery(event.target.value)}
                  placeholder="Search chats and messages"
                  aria-label="Search chat history"
                  className="mb-3 w-full select-text rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-xs text-white placeholder:text-neutral-500 focus:border-sky-400/60 focus:outline-none focus:ring-2 focus:ring-sky-400/20"
                />
              )}
              <button
                type="button"
                className="chat-new-button mb-3 w-full rounded-lg bg-white px-4 py-2 font-medium text-black transition-colors hover:bg-neutral-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                onClick={() => createNewChat()}
              >
                New Chat
              </button>
              {isDeveloperAccount && histories.length > 0 && (
                <div className="mb-3">
                  <button
                    type="button"
                    onClick={() => void auditSavedHistory()}
                    disabled={isAnomalyAuditRunning}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-xs font-medium text-amber-100 transition hover:bg-amber-400/10 disabled:cursor-wait disabled:opacity-60"
                  >
                    {isAnomalyAuditRunning
                      ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                      : <AlertTriangle size={14} aria-hidden="true" />}
                    {isAnomalyAuditRunning ? "Auditing chats..." : "Audit saved chats"}
                  </button>
                  {anomalyAuditMessage && (
                    <p className="mt-2 px-1 text-[11px] leading-4 text-neutral-400" role="status" aria-live="polite">
                      {anomalyAuditMessage}
                    </p>
                  )}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto pr-1 modern-scroll">
              {hasSession && (
                <>
                  {visibleModeHistories.length === 0 && (
                    <p className="px-1">
                      {normalizedHistorySearchQuery
                        ? `No matching ${activeAgentName} chats`
                        : `No ${activeAgentName} chats yet`}
                    </p>
                  )}
                  <div className="space-y-1.5">
                    {visibleModeHistories.map((h) => (
                      <div
                        key={h.id}
                        className={`group flex min-w-0 items-center gap-1 rounded-xl border px-1 py-0.5 transition-[color,background-color,border-color,opacity] duration-200 ${
                          h.id === activeHistoryId
                            ? "border-neutral-700 bg-neutral-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                            : `border-white/[0.06] bg-white/[0.025] hover:border-white/10 hover:bg-white/[0.05] ${
                                loadingHistoryIds.size > 0 && !loadingHistoryIds.has(h.id)
                                  ? "opacity-40"
                                  : "opacity-100"
                              }`
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => loadHistory(h.id)}
                          aria-current={h.id === activeHistoryId ? "page" : undefined}
                          className="min-w-0 flex-1 rounded-lg px-3 py-1 text-left"
                        >
                          <span className={`flex min-w-0 items-center gap-1.5 text-xs ${h.id === activeHistoryId ? "font-medium text-neutral-100" : "text-neutral-200 group-hover:text-white"}`}>
                            {loadingHistoryIds.has(h.id) && (
                              <span
                                role="status"
                                aria-label={`${activeAgentName} is thinking`}
                                className="shrink-0 text-sky-400"
                              >
                                <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
                              </span>
                            )}
                            <span className="min-w-0 flex-1 truncate leading-4">{h.title}</span>
                            {isDeveloperAccount && historyAnomalies[h.id]?.length ? (
                              <span
                                title={historyAnomalies[h.id]?.map((anomaly) => anomaly.detail).join(" ") || ""}
                                className="shrink-0 text-amber-300"
                              >
                                <AlertTriangle
                                  size={13}
                                  aria-label={`${historyAnomalies[h.id]?.length ?? 0} chat warning findings`}
                                />
                              </span>
                            ) : null}
                            {unreadHistoryIds.has(h.id) && (
                              <span
                                role="img"
                                aria-label="Unread AI response"
                                title="Unread AI response"
                                className="h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.65)]"
                              />
                            )}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteHistory(h.id)}
                          aria-label={`Delete ${h.title}`}
                          title="Delete chat"
                          className="mr-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-rose-400/10 hover:text-rose-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              </div>
            </section>

          </div>
          {/* Profile / user management at bottom */}
          <div className="mt-4 border-t border-neutral-800 pt-3">
            {isAuthLoading ? (
              <div className="px-3 py-2 text-sm text-neutral-400">Loading account...</div>
            ) : hasSession ? (
              <>
                <button onClick={() => setIsProfileOpen((s) => !s)} className="flex w-full items-center gap-3 rounded-md px-3 py-2 hover:bg-neutral-800">
                  <img
                    src={accountProfile.picture}
                    alt={accountProfile.name}
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                  <div className="min-w-0 text-left">
                    <div className="truncate text-white">{accountProfile.name}</div>
                    <div className="text-xs text-neutral-400">{accountProfile.email}</div>
                  </div>
                  <div className="text-neutral-400">{isProfileOpen ? '▾' : '▸'}</div>
                </button>

                {isProfileOpen && (
                  <div className="mt-2 space-y-2 text-sm">
                    <button type="button" onClick={openUserPanel} className="w-full rounded px-3 py-2 text-left hover:bg-neutral-800">Account Settings</button>
                    <button type="button" onClick={() => loginWithRedirect({ appState: { returnTo: "/chat" } })} className="w-full rounded px-3 py-2 text-left hover:bg-neutral-800">Switch account</button>
                    <button type="button" onClick={() => {
                      void logout({ logoutParams: { returnTo: typeof window !== "undefined" ? window.location.origin : undefined } });
                    }} className="w-full rounded px-3 py-2 text-left hover:bg-neutral-800">Log out</button>
                  </div>
                )}
              </>
            ) : (
              <button type="button" onClick={() => loginWithRedirect({ appState: { returnTo: "/chat" } })} className="w-full rounded-md bg-white px-4 py-2 text-sm font-medium text-black">
                Log in
              </button>
            )}
            {hasSession && (
              <div className="mt-2 flex justify-end px-3">
                <span className="inline-flex h-6 items-center rounded-md border border-neutral-100/70 bg-gradient-to-r from-neutral-400 via-neutral-100 to-neutral-300 px-2.5 text-[11px] font-semibold leading-none text-neutral-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_0_14px_rgba(212,212,216,0.16)]">
                  {planName}
                </span>
              </div>
            )}
          </div>
        </div>
      </aside>

      {isSidebarOpen && <div className="fixed inset-0 z-30 bg-black/50 md:hidden" onClick={() => setIsSidebarOpen(false)} aria-hidden />}

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 shrink-0 border-b border-neutral-800 bg-neutral-900 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {!isIncognito && (
                <button
                  className="flex h-10 w-10 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white md:hidden"
                  onClick={() => setIsSidebarOpen((s) => !s)}
                  aria-label="Open chat sidebar"
                  title="Open chat sidebar"
                >
                  <PanelLeftOpen size={20} aria-hidden="true" />
                </button>
              )}
              {!isIncognito && !isHistoryVisible && (
                <button
                  type="button"
                  className="hidden h-10 w-10 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white md:inline-flex"
                  onClick={() => setIsHistoryVisible(true)}
                  aria-label="Show chat history"
                  title="Show chat history"
                >
                  <PanelLeftOpen size={20} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {hasSession && activeAgent === "teller" && (
                <button
                  type="button"
                  onClick={toggleIncognito}
                  disabled={loading || !historyHydratedRef.current}
                  aria-label={isIncognito ? "Turn off Incognito mode" : "Start Incognito chat"}
                  aria-pressed={isIncognito}
                  title={isIncognito ? "Turn off Incognito mode" : "Start Incognito chat"}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border shadow-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:cursor-not-allowed disabled:opacity-50 ${
                    isIncognito
                      ? "border-violet-300/70 bg-violet-400/15 text-violet-200 shadow-[0_0_18px_rgba(167,139,250,0.2)]"
                      : "border-neutral-700 bg-neutral-900/70 text-neutral-300 hover:border-violet-300/60 hover:bg-neutral-800 hover:text-violet-200"
                  }`}
                >
                  <VenetianMask size={18} strokeWidth={1.8} aria-hidden="true" />
                </button>
              )}
              {activeAgent !== "teller" && (
                <button
                  type="button"
                  onClick={() => switchMode("teller")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800 hover:text-white"
                >
                  <ArrowLeft size={16} aria-hidden="true" />
                  Back to main agent
                </button>
              )}
              {hasSession && planName === "Free" && (
                <PayPalUpgradeButton
                  plan="pro-monthly"
                  className="rounded-md bg-blue-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500"
                >
                  Upgrade
                </PayPalUpgradeButton>
              )}
              <div className="relative" data-popover>
                <button
                  type="button"
                  onClick={() => setIsThemeMenuOpen((open) => !open)}
                  className="theme-toggle-button flex h-10 w-10 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900/70 text-neutral-300 shadow-sm transition hover:border-neutral-500 hover:bg-neutral-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                  aria-label={`Change theme, currently ${theme}`}
                  title={`Theme: ${theme}`}
                  aria-haspopup="menu"
                  aria-expanded={isThemeMenuOpen}
                >
                  {theme === "light" ? (
                    <Sun size={18} aria-hidden="true" />
                  ) : theme === "dark" ? (
                    <Moon size={18} aria-hidden="true" />
                  ) : (
                    <Monitor size={18} aria-hidden="true" />
                  )}
                </button>
                {isThemeMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Theme options"
                    className="absolute right-0 top-12 z-20 w-40 rounded-xl border border-neutral-700 bg-neutral-900/95 p-1.5 shadow-xl backdrop-blur-xl"
                  >
                    {(["auto", "dark", "light"] as Theme[]).map((option) => {
                      const ThemeOptionIcon = option === "light" ? Sun : option === "dark" ? Moon : Monitor;
                      return (
                        <button
                          key={option}
                          type="button"
                          onClick={() => {
                            setTheme(option);
                            setIsThemeMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm capitalize transition ${
                            theme === option
                              ? "bg-neutral-800 text-white"
                              : "text-neutral-300 hover:bg-neutral-800"
                          }`}
                          role="menuitemradio"
                          aria-checked={theme === option}
                        >
                          <ThemeOptionIcon size={16} aria-hidden="true" />
                          <span className="flex-1">{option}</span>
                          {theme === option && <Check size={15} aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {isToolsOpen ? (
          <section aria-labelledby="tools-heading" className="min-h-0 flex-1 overflow-y-auto p-4 modern-scroll">
            <div className="mx-auto max-w-6xl">
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 id="tools-heading" className="text-2xl font-semibold text-white">Tools</h1>
                  <p className="mt-1 text-sm text-neutral-400">Browse app connectors and manage account connections.</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsToolsOpen(false);
                    setIntegrationSearchQuery("");
                  }}
                  className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
                >
                  Back to chat
                </button>
              </div>

              {integrationError && (
                <p className="mb-4 rounded-lg border border-rose-900/70 bg-rose-950/40 px-4 py-3 text-sm text-rose-200" role="alert">
                  {integrationError}
                </p>
              )}

              {!isAuthenticated && !isAuthLoading ? (
                <div className="rounded-xl border border-neutral-800 bg-neutral-900 px-5 py-10 text-center">
                  <p className="text-neutral-300">Sign in to browse and connect app integrations.</p>
                  <button
                    type="button"
                    onClick={() => loginWithRedirect({ appState: { returnTo: "/chat" } })}
                    className="mt-4 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-neutral-200"
                  >
                    Log in
                  </button>
                </div>
              ) : (
                <>
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                    <label className="relative min-w-56 flex-1">
                      <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
                      <input
                        type="search"
                        value={integrationSearchQuery}
                        onChange={(event) => setIntegrationSearchQuery(event.target.value)}
                        placeholder="Search app integrations"
                        aria-label="Search app integrations"
                        className="w-full select-text rounded-lg border border-neutral-700 bg-neutral-950 py-2 pl-9 pr-3 text-sm text-white placeholder:text-neutral-500 focus:border-neutral-500 focus:outline-none focus:ring-2 focus:ring-neutral-500/20"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setIntegrationRefreshKey((current) => current + 1)}
                      disabled={isLoadingIntegrations}
                      className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-200 transition hover:bg-neutral-800 disabled:opacity-50"
                    >
                      {isLoadingIntegrations ? "Refreshing..." : "Refresh"}
                    </button>
                  </div>

                  <div className="mb-6 flex gap-2 overflow-x-auto pb-1 modern-scroll" aria-label="Integration categories">
                    {(["All", ...INTEGRATION_CATEGORIES, "Other"] as Array<IntegrationCategory | "All">).map((category) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setIntegrationCategory(category)}
                        className={`shrink-0 rounded-full border px-3 py-1.5 text-sm transition ${
                          integrationCategory === category
                            ? "border-neutral-300 bg-neutral-100 text-neutral-950"
                            : "border-neutral-700 text-neutral-300 hover:bg-neutral-800"
                        }`}
                        aria-pressed={integrationCategory === category}
                      >
                        {category}
                      </button>
                    ))}
                  </div>

                  {!isLoadingIntegrations && integrationToolkits.some(isToolkitInstalled) && (
                    <section className="mb-8" aria-labelledby="installed-tools-heading">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div>
                          <h2 id="installed-tools-heading" className="text-lg font-semibold text-white">Installed addons</h2>
                          <p className="mt-1 text-sm text-neutral-500">Connected apps ready for Grod to use.</p>
                        </div>
                        <span className="rounded-full border border-neutral-700 px-2.5 py-1 text-xs text-neutral-400">
                          {integrationToolkits.filter(isToolkitInstalled).length} installed
                        </span>
                      </div>
                      <div className="flex gap-3 overflow-x-auto pb-2 modern-scroll">
                        {integrationToolkits
                          .filter(isToolkitInstalled)
                          .filter((toolkit) => (
                            !integrationSearchQuery.trim() ||
                            toolkit.name.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase()) ||
                            toolkit.slug.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase())
                          ))
                          .map((toolkit) => (
                            <article
                              key={toolkit.slug}
                              className="flex w-64 shrink-0 items-center gap-3 rounded-2xl border border-emerald-900/60 bg-neutral-900 p-3"
                            >
                              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-neutral-700 bg-neutral-800">
                                <Image
                                  src={getIntegrationLogoUrl(toolkit)}
                                  alt=""
                                  width={48}
                                  height={48}
                                  unoptimized
                                  className="h-full w-full object-contain"
                                />
                              </span>
                              <div className="min-w-0 flex-1">
                                <h3 className="truncate text-sm font-semibold text-white">{toolkit.name}</h3>
                                <p className="mt-0.5 text-xs text-emerald-300">Installed</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => toolkit.connected
                                  ? void disconnectComposioToolkit(toolkit)
                                  : uninstallAutoInstalledToolkit(toolkit)}
                                disabled={connectingToolkit !== null}
                                className="shrink-0 rounded-full border border-neutral-700 px-2.5 py-1.5 text-xs font-medium text-neutral-300 transition hover:border-rose-800 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                                aria-label={`Uninstall ${toolkit.name}`}
                              >
                                {connectingToolkit === toolkit.slug ? "Removing..." : "Uninstall"}
                              </button>
                            </article>
                          ))}
                      </div>
                      {selectedImageTemplatePrompt && (
                        <p className="mt-2 px-2 text-xs text-sky-200">
                          Template instructions are in your prompt and can be edited before sending.
                        </p>
                      )}
                    </section>
                  )}

                  {integrationToolkits.length === 0 && !isLoadingIntegrations && !integrationError ? (
                    <p className="rounded-xl border border-dashed border-neutral-700 px-4 py-16 text-center text-neutral-400">
                      No app integrations are currently available.
                    </p>
                  ) : (
                    <div className="space-y-8">
                      {([...INTEGRATION_CATEGORIES, "Other"] as IntegrationCategory[])
                        .map((category) => ({
                          category,
                          toolkits: integrationToolkits.filter((toolkit) => (
                            getIntegrationCategory(toolkit) === category &&
                            (integrationCategory === "All" || integrationCategory === category) &&
                            (!integrationSearchQuery.trim() ||
                              toolkit.name.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase()) ||
                              toolkit.slug.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase()))
                          )),
                        }))
                        .filter(({ toolkits }) => toolkits.length > 0)
                        .map(({ category, toolkits }) => (
                          <section key={category} aria-labelledby={`integration-category-${category.replace(/[^a-zA-Z0-9]+/g, "-").toLocaleLowerCase()}`}>
                            <div className="mb-3 flex items-center gap-3">
                              <h2
                                id={`integration-category-${category.replace(/[^a-zA-Z0-9]+/g, "-").toLocaleLowerCase()}`}
                                className="text-lg font-semibold text-white"
                              >
                                {category}
                              </h2>
                              <span className="rounded-full border border-neutral-800 px-2 py-0.5 text-xs text-neutral-500">
                                {toolkits.length}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                              {toolkits.map((toolkit) => (
                                <article key={toolkit.slug} className="flex min-h-44 flex-col rounded-2xl border border-neutral-800 bg-neutral-900 p-4">
                                  <div className="flex items-start gap-3">
                                    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-neutral-700 bg-neutral-800">
                                      <Image
                                        src={getIntegrationLogoUrl(toolkit)}
                                        alt=""
                                        width={40}
                                        height={40}
                                        unoptimized
                                        className="h-full w-full object-contain"
                                      />
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <h3 className="truncate font-semibold text-white">{toolkit.name}</h3>
                                      <p className="mt-1 text-xs text-neutral-500">
                                        {isToolkitInstalled(toolkit)
                                          ? (toolkit.connected ? "Connected" : "Installed")
                                          : "Not installed"}
                                      </p>
                                    </div>
                                    {isToolkitInstalled(toolkit) && <Check size={17} className="mt-0.5 shrink-0 text-emerald-300" aria-label="Installed" />}
                                  </div>
                                  {toolkit.description && (
                                    <p className="mt-3 line-clamp-3 flex-1 text-sm leading-5 text-neutral-400">{toolkit.description}</p>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => isToolkitInstalled(toolkit)
                                      ? (toolkit.connected
                                        ? void disconnectComposioToolkit(toolkit)
                                        : uninstallAutoInstalledToolkit(toolkit))
                                      : void connectComposioToolkit(toolkit.slug)}
                                    disabled={connectingToolkit !== null}
                                    className={`mt-4 self-start rounded-full border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                      isToolkitInstalled(toolkit)
                                        ? "border-neutral-700 text-neutral-300 hover:border-rose-800 hover:text-rose-300"
                                        : "border-neutral-700 text-neutral-200 hover:bg-neutral-800"
                                    }`}
                                  >
                                    {connectingToolkit === toolkit.slug
                                      ? (isToolkitInstalled(toolkit) ? "Uninstalling..." : "Installing...")
                                      : isToolkitInstalled(toolkit) ? "Uninstall" : "Install"}
                                  </button>
                                </article>
                              ))}
                            </div>
                          </section>
                        ))}
                    </div>
                  )}
                  {!isLoadingIntegrations && integrationToolkits.length > 0 && integrationSearchQuery.trim() && !integrationToolkits.some((toolkit) => (
                    (integrationCategory === "All" || getIntegrationCategory(toolkit) === integrationCategory) &&
                    (
                      toolkit.name.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase()) ||
                      toolkit.slug.toLocaleLowerCase().includes(integrationSearchQuery.trim().toLocaleLowerCase())
                    )
                  )) && (
                    <p className="py-12 text-center text-sm text-neutral-400">No integrations match that search.</p>
                  )}
                </>
              )}
            </div>
          </section>
        ) : isImageHistoryOpen ? (
          <section aria-labelledby="generated-image-history-heading" className="min-h-0 flex-1 overflow-hidden p-4">
            <div className="mx-auto flex h-full max-w-[1600px] flex-col">
              <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 id="generated-image-history-heading" className="text-2xl font-semibold text-white">File history</h1>
                  <p className="mt-1 text-sm text-neutral-400">Your generated images, projects, and documents, together in one place.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsImageHistoryOpen(false)}
                  className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
                >
                  Back to chat
                </button>
              </div>

              {generatedImagesError && (
                <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-900/70 bg-rose-950/40 px-4 py-3 text-sm text-rose-200" role="alert">
                  <span>{generatedImagesError}</span>
                  {!hasSession && (
                    <button type="button" onClick={() => loginWithRedirect({ appState: { returnTo: "/chat" } })} className="rounded-md bg-white px-3 py-1.5 font-medium text-neutral-950">
                      Log in
                    </button>
                  )}
                  {hasSession && (
                    <button
                      type="button"
                      onClick={() => {
                        void loadGeneratedImages(generatedImageRetryResetRef.current);
                        void loadGeneratedFiles(true);
                      }}
                      disabled={isGeneratedImagesLoading || generatedFilesLoading}
                      className="rounded-md border border-rose-300/30 px-3 py-1.5 font-medium text-rose-100 transition hover:bg-rose-900/40 disabled:opacity-50"
                    >
                      {isGeneratedImagesLoading || generatedFilesLoading ? "Loading..." : "Retry"}
                    </button>
                  )}
                </div>
              )}

              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto modern-scroll lg:flex-row lg:overflow-hidden">
                <div className="min-h-0 flex-1 lg:overflow-y-auto lg:pr-1 modern-scroll">
                  {(isGeneratedImagesLoading || generatedFilesLoading) && historyPreviewItems.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-16 text-neutral-400" role="status">
                      <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
                      Loading your file history...
                    </div>
                  ) : historyPreviewItems.length === 0 && !generatedImagesError ? (
                    <p className="rounded-xl border border-dashed border-neutral-700 px-4 py-16 text-center text-neutral-400">
                      No files yet. Generated images and documents will appear here.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                      {historyPreviewItems.map((item) => {
                        const isSelected = selectedHistoryPreviewKey === item.key;
                        if (item.kind === "image") {
                          const { image } = item;
                          return (
                            <article key={item.key} className="relative min-w-0">
                              <button
                                type="button"
                                onClick={() => selectHistoryPreview(item)}
                                aria-label={`Preview generated image from ${new Date(image.createdAt).toLocaleDateString()}`}
                                aria-pressed={isSelected}
                                className={`block w-full overflow-hidden rounded-xl border bg-neutral-900 text-left transition ${
                                  isSelected ? "border-blue-400 ring-1 ring-blue-400/40" : "border-neutral-800 hover:border-neutral-600"
                                }`}
                              >
                                <img
                                  src={image.imageUrl}
                                  alt="Generated image"
                                  loading="lazy"
                                  className="aspect-square w-full bg-neutral-950 object-contain"
                                />
                                <div className="px-3 py-2 text-xs text-neutral-400">
                                  <time dateTime={image.createdAt}>{new Date(image.createdAt).toLocaleString()}</time>
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteGeneratedImage(image)}
                                className="absolute right-2 top-2 rounded-lg border border-neutral-700 bg-neutral-950/90 p-2 text-neutral-300 transition hover:border-rose-700 hover:bg-rose-950 hover:text-rose-200"
                                aria-label="Delete generated image"
                                title="Delete from file history"
                              >
                                <Trash2 size={15} aria-hidden="true" />
                              </button>
                            </article>
                          );
                        }

                        const { file } = item;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => selectHistoryPreview(item)}
                            aria-label={`Preview ${file.fileName}`}
                            aria-pressed={isSelected}
                            className={`block min-w-0 overflow-hidden rounded-xl border bg-neutral-900 text-left transition ${
                              isSelected ? "border-blue-400 ring-1 ring-blue-400/40" : "border-neutral-800 hover:border-neutral-600"
                            }`}
                          >
                            <div className="flex aspect-square items-center justify-center bg-neutral-950">
                              <DocumentFileBadge file={file} large />
                            </div>
                            <div className="min-w-0 px-3 py-2">
                              <p className="truncate text-sm font-medium text-neutral-100" title={file.fileName}>{file.fileName}</p>
                              <p className="mt-1 text-xs text-neutral-400">
                                <time dateTime={file.createdAt}>{new Date(file.createdAt).toLocaleString()}</time>
                                {" · "}
                                {(file.fileSize / 1024).toFixed(0)} KB
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(generatedImagesHasMore || generatedFilesHasMore) && (
                    <div className="py-5 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          if (generatedImagesHasMore) void loadGeneratedImages();
                          if (generatedFilesHasMore) void loadGeneratedFiles();
                        }}
                        disabled={isGeneratedImagesLoading || generatedFilesLoading}
                        className="rounded-lg border border-neutral-700 px-5 py-2.5 text-sm text-neutral-200 transition hover:bg-neutral-800 disabled:opacity-50"
                      >
                        {isGeneratedImagesLoading || generatedFilesLoading ? "Loading..." : "Load more"}
                      </button>
                    </div>
                  )}
                </div>

                <aside className="flex min-h-[22rem] flex-1 flex-col overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900 lg:min-h-0 lg:w-[48%] lg:flex-none">
                  <div className="flex shrink-0 items-center justify-between gap-3 border-b border-neutral-800 px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-neutral-100">Preview</h2>
                      {selectedHistoryPreview && (
                        <p className="mt-1 truncate text-xs text-neutral-400">
                          {selectedHistoryPreview.kind === "file"
                            ? selectedHistoryPreview.file.fileName
                            : "Generated image"}
                        </p>
                      )}
                    </div>
                    {selectedHistoryPreview?.kind === "file" && (
                      <DocumentFileBadge file={selectedHistoryPreview.file} />
                    )}
                  </div>

                  <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-neutral-950">
                    {!selectedHistoryPreview ? (
                      <p className="px-6 text-center text-sm text-neutral-500">Select an image or file to preview it here.</p>
                    ) : selectedHistoryPreview.kind === "image" ? (
                      <img
                        src={selectedHistoryPreview.image.imageUrl}
                        alt="Selected generated image preview"
                        className="h-full w-full object-contain"
                      />
                    ) : historyPreviewUnavailable ? (
                      <p className="max-w-sm px-6 text-center text-sm text-neutral-400">
                        ZIP archives are saved in File history but cannot be previewed here. Download the file to inspect it.
                      </p>
                    ) : historyPreviewLoading ? (
                      <div className="flex items-center gap-2 text-sm text-neutral-400" role="status">
                        <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
                        Preparing preview...
                      </div>
                    ) : historyPreviewError ? (
                      <div className="flex flex-col items-center gap-3 px-5 text-center">
                        <p className="text-sm text-rose-300" role="alert">{historyPreviewError}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryFilePreviewState({
                              key: selectedHistoryPreview.key,
                              status: "loading",
                            });
                            setHistoryPreviewAttempt((attempt) => attempt + 1);
                          }}
                          className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:bg-neutral-800"
                        >
                          Retry preview
                        </button>
                      </div>
                    ) : historyPreviewUrl ? (
                      <iframe
                        title={`Preview of ${selectedHistoryPreview.file.fileName}`}
                        src={historyPreviewUrl}
                        className="h-full w-full bg-white"
                      />
                    ) : (
                      <p className="px-6 text-center text-sm text-neutral-500">Preview is unavailable for this file.</p>
                    )}
                  </div>

                  {selectedHistoryPreview && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-neutral-800 px-4 py-3">
                      {selectedHistoryPreview.kind === "image" ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openGeneratedImageEditor(selectedHistoryPreview.image)}
                            className="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-800"
                          >
                            Edit
                          </button>
                          <a
                            href={selectedHistoryPreview.image.imageUrl}
                            download={`grod-generated-${selectedHistoryPreview.image.id}.png`}
                            className="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-800"
                          >
                            Download
                          </a>
                          <button
                            type="button"
                            onClick={() => void deleteGeneratedImage(selectedHistoryPreview.image)}
                            className="rounded-lg border border-rose-900/70 px-3 py-2 text-xs text-rose-200 hover:bg-rose-950/60"
                          >
                            Delete
                          </button>
                        </>
                      ) : (
                        <>
                          {(getOfficeDocumentBrand(selectedHistoryPreview.file)?.name === "Word" ||
                            getOfficeDocumentBrand(selectedHistoryPreview.file)?.name === "Excel") && (
                            <button
                              type="button"
                              onClick={() => void editGeneratedOfficeFile(selectedHistoryPreview.file)}
                              className="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-800"
                            >
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void downloadAccountFile(
                              selectedHistoryPreview.file.id,
                              selectedHistoryPreview.file.fileName,
                            ).catch((error: unknown) => setGeneratedImagesError(getErrorMessage(error)))}
                            className="rounded-lg border border-neutral-700 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-800"
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteAccountFile(selectedHistoryPreview.file)}
                            className="rounded-lg border border-rose-900/70 px-3 py-2 text-xs text-rose-200 hover:bg-rose-950/60"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </aside>
              </div>
            </div>
          </section>
        ) : (
          <>
        <div className={`flex min-h-0 flex-1 flex-col ${isMainAgentWelcome ? "justify-center overflow-y-auto" : ""}`}>
        <div
          ref={messagesScrollRef}
          data-chat-messages="true"
          onScroll={updateScrollDown}
          className={`min-h-0 ${
            isMainAgentWelcome ? "flex-none overflow-visible" : "flex-1 overflow-y-auto"
          } ${isMainAgentWelcome ? "-translate-y-8" : ""} p-4 modern-scroll`}
        >
          <div className={`mx-auto flex min-w-0 max-w-3xl flex-col space-y-4 ${isThinking ? "pb-[70vh]" : ""}`}>
            {messages.map((message, index) => (
              shouldHideWelcomeGreeting && index === 0 ? null :
              <div
                key={index}
                data-chat-user-prompt={index === latestUserMessageIndex ? "true" : undefined}
                className={message.role === "assistant"
                  ? `chat-assistant-message group min-w-0 w-full [overflow-wrap:anywhere] ${
                    isMainAgentWelcome ? "text-center" : ""
                  } ${
                    index === latestAssistantMessageIndex ? "chat-assistant-enter" : ""
                  }`
                  : message.file?.type.startsWith("image/")
                    ? "group ml-auto flex w-fit min-w-0 max-w-[85%] flex-col self-end text-left [overflow-wrap:anywhere]"
                    : `group ml-auto w-fit min-w-0 max-w-[85%] self-end overflow-hidden rounded-3xl rounded-br-lg px-4 py-2.5 text-left [overflow-wrap:anywhere] ${
                        message.promptAction ? "bg-neutral-800" : "bg-blue-600"
                      }`}
              >
                {message.role === "user" && message.file && (
                  <div className={message.file.type.startsWith("image/") ? "mb-2 self-end" : "mb-3"}>
                    {message.file.type.startsWith("image/") ? (
                      <img
                        src={message.file.dataUrl}
                        alt={message.file.name || "Attached image"}
                        className="max-h-64 max-w-full object-contain"
                      />
                    ) : (
                      <span className="inline-flex max-w-full items-center gap-2 rounded-lg border border-neutral-600 bg-neutral-700/80 px-3 py-2 text-xs text-neutral-100">
                        <Paperclip size={14} aria-hidden="true" />
                        <span className="truncate">{message.file.name}</span>
                      </span>
                    )}
                  </div>
                )}
                {message.documentFiles?.map((file) => (
                  <ChatDocumentCard
                    key={`${file.id || file.fileName}-${index}`}
                    file={file}
                    compact={isPrimaryAgentSession}
                    onDownload={() => {
                      void downloadChatDocument(file).catch((error: unknown) => setSpeechError(getErrorMessage(error)));
                    }}
                  />
                ))}
                {message.videoUrl && (
                  <div className="mb-3">
                    <video
                      src={message.videoUrl}
                      controls
                      preload="metadata"
                      className="max-h-[min(70vh,640px)] max-w-full rounded-md"
                      aria-label={message.videoDescription || "Generated video"}
                    />
                    {message.role === "assistant" && (
                      <a
                        href={message.videoUrl}
                        download={`grod-video-${index + 1}.mp4`}
                        className="mt-3 inline-flex w-fit items-center gap-2 rounded-xl border border-neutral-700 bg-neutral-900/80 px-3 py-2 text-xs text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800"
                      >
                        <Download size={14} aria-hidden="true" />
                        Download video
                      </a>
                    )}
                  </div>
                )}
                {(message.imageUrl || message.imageSearchResults?.length) && (
                  <div className="mb-3">
                    {message.imageUrl && (
                      <>
                        <img
                          src={message.imageUrl}
                          alt={message.imageDescription || "Generated image"}
                          className="max-h-[min(70vh,640px)] max-w-full rounded-md object-contain"
                        />
                        {message.role === "assistant" && (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            {isPrimaryAgentSession && (
                              <>
                                <a
                                  href={message.imageUrl}
                                  download={getImageDownloadFilename(message.imageUrl, index)}
                                  title={`Download ${getImageDownloadFilename(message.imageUrl, index)}`}
                                  className="inline-flex w-fit max-w-full items-center gap-2 rounded-xl border border-neutral-700 bg-neutral-900/80 px-3 py-2 text-xs text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800"
                                >
                                  <Download size={14} aria-hidden="true" />
                                  <span className="max-w-[min(28rem,calc(100vw-7rem))] truncate">
                                    {getImageDownloadFilename(message.imageUrl, index)}
                                  </span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const imageUrl = message.imageUrl;
                                    if (!imageUrl) return;
                                    const storagePath = message.imageStoragePath?.startsWith("postgres:")
                                      ? message.imageStoragePath
                                      : undefined;
                                    setPendingFile({
                                      name: getImageDownloadFilename(imageUrl, index),
                                      type: getImageContentType(imageUrl),
                                      size: getImageDataSize(imageUrl),
                                      dataUrl: imageUrl,
                                      ...(storagePath ? { storagePath } : {}),
                                    });
                                    setSpeechError("");
                                  }}
                                  className="inline-flex w-fit max-w-full items-center gap-2 rounded-xl border border-neutral-700 bg-neutral-900/80 px-3 py-2 text-xs text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800"
                                  aria-label="Attach generated image to next message"
                                  title="Attach generated image to next message"
                                >
                                  <Paperclip size={14} aria-hidden="true" />
                                  Attach image
                                </button>
                              </>
                            )}
                            {message.imageStoragePath?.startsWith("postgres:") && (
                              <button
                                type="button"
                                onClick={() => {
                                  setImageEditTarget(message);
                                  setImageEditPrompt("");
                                }}
                                className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-neutral-300 transition hover:bg-white/10 hover:text-white"
                                aria-label="Edit image"
                                title="Edit image"
                              >
                                <Pencil size={17} aria-hidden="true" />
                                Edit
                              </button>
                            )}
                          </div>
                        )}
                        {message.imageDescription && (
                          <p className="mt-2 text-sm leading-6 text-neutral-300">
                            {message.imageDescription}
                          </p>
                        )}
                      </>
                    )}
                    {message.imageSearchResults?.length ? (
                      <section className="mt-4" aria-label="Image search results">
                        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-400">
                          Images from the web
                        </h3>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {message.imageSearchResults.map((image) => (
                            <div
                              key={image.imageUrl}
                              className="group min-w-0 overflow-hidden rounded-xl bg-neutral-900/70 transition hover:bg-neutral-800"
                            >
                              <a
                                href={image.sourcePageUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="block min-w-0"
                                title={`View source: ${image.title}`}
                              >
                                <img
                                  src={image.imageUrl}
                                  alt={image.title}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="aspect-[4/3] w-full object-cover transition group-hover:scale-[1.02]"
                                />
                                <span className="block truncate px-2.5 py-2 text-xs text-neutral-300">
                                  {image.title}
                                </span>
                              </a>
                              {image.mediaId && isPrimaryAgentSession && (
                                <div className="flex flex-wrap items-center gap-1.5 border-t border-neutral-800 px-2 py-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const mediaId = image.mediaId;
                                      if (!mediaId) return;
                                      const fileName = getSearchedImageFilename(image);
                                      void downloadAccountFile(mediaId, fileName)
                                        .catch((error: unknown) => setSpeechError(getErrorMessage(error)));
                                    }}
                                    title={`Download ${getSearchedImageFilename(image)}`}
                                    className="inline-flex w-fit max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-[11px] text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800"
                                  >
                                    <Download size={12} aria-hidden="true" />
                                    <span className="max-w-[min(12rem,calc(100vw-7rem))] truncate">
                                      {getSearchedImageFilename(image)}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!image.mediaId) return;
                                      setPendingFile({
                                        name: getSearchedImageFilename(image),
                                        type: image.contentType || "image/jpeg",
                                        size: image.fileSize || 0,
                                        dataUrl: image.imageUrl,
                                        storagePath: `postgres:${image.mediaId}`,
                                      });
                                      setSpeechError("");
                                    }}
                                    className="inline-flex w-fit shrink-0 items-center gap-1 rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-[11px] text-neutral-200 transition hover:border-neutral-500 hover:bg-neutral-800"
                                    aria-label={`Attach ${getSearchedImageFilename(image)} to next message`}
                                    title="Attach image to next message"
                                  >
                                    <Paperclip size={12} aria-hidden="true" />
                                    Attach
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    ) : null}
                  </div>
                )}
                <div className={`min-w-0 max-w-full [overflow-wrap:anywhere] ${
                  message.role === "assistant" && isMainAgentWelcome
                    ? "font-sans text-3xl font-semibold leading-tight tracking-[-0.04em] sm:text-4xl"
                    : "text-sm leading-7"
                } ${
                  message.role === "user" && message.promptAction ? "flex items-start gap-2" : ""
                } select-text`}>
                  {message.role === "user" && message.promptAction && (
                    <span className="mt-1 shrink-0 text-neutral-300" aria-hidden="true">
                      {message.promptAction === "image" ? (
                        <ImagePlus size={16} />
                      ) : message.promptAction === "write" ? (
                        <PenLine size={16} />
                      ) : message.promptAction === "code" ? (
                        <Code2 size={16} />
                      ) : (
                        <Search size={16} />
                      )}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                  {message.role === "assistant" &&
                  index === latestAssistantMessageIndex &&
                  index > 0 ? (
                    <ProgressiveResponse content={message.content}>
                      {(visibleContent) => (
                        <FormattedMessage
                          content={visibleContent}
                          onCopyCode={(code) => void copyText(code, index)}
                          onCreateProjectZip={isPrimaryAgentSession
                            ? (code) => void sendMessage("Create a downloadable project ZIP from this code.", undefined, code)
                            : undefined}
                          projectZipDisabled={loading || Boolean(pendingFile)}
                        />
                      )}
                    </ProgressiveResponse>
                  ) : (
                    <FormattedMessage
                      content={getPromptActionMessageContent(message)}
                      showCodeCopy={message.role === "assistant"}
                      onCopyCode={(code) => void copyText(code, index)}
                      onCreateProjectZip={message.role === "assistant" && isPrimaryAgentSession
                        ? (code) => void sendMessage("Create a downloadable project ZIP from this code.", undefined, code)
                        : undefined}
                      projectZipDisabled={loading || Boolean(pendingFile)}
                    />
                  )}
                  </span>
                </div>
                {message.role === "assistant" &&
                  activeAgent === "teller" &&
                  index === messages.length - 1 &&
                  message.choices?.length ? (
                    <div className="mt-4" aria-label="Suggested answers">
                      <p className="mb-2 text-xs font-medium text-neutral-400">Choose a response</p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {message.choices.map((choice) => (
                          <button
                            key={choice}
                            type="button"
                            onClick={() => void sendMessage(choice)}
                            disabled={!hasSession || loading || (thinkMode ? thinkWouldExceedChatLimit : monthlyChatCount >= usageLimit)}
                            className="rounded-full border border-neutral-600 bg-neutral-900/70 px-3 py-2 text-center text-xs leading-5 text-neutral-200 transition hover:border-neutral-400 hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {choice}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                {voiceReplyPlayback?.index === index &&
                  voiceReplyPlayback.historyId === activeHistoryId &&
                  voiceReplyPlayback.content === getVoiceContent(message) && (
                    <p className="mt-3 border-l-2 border-sky-400 pl-3 text-sm leading-6 text-sky-200" role="status" aria-live="polite">
                      <span className="mr-2 text-xs font-medium uppercase tracking-wide text-sky-400">Reading</span>
                      {voiceReplyPlayback.segment}
                    </p>
                  )}
                {!(message.role === "assistant" && isMainAgentWelcome) && (
                <div className="mt-3 flex gap-2 pt-2 opacity-70">
                  {message.role === "assistant" ? (
                    <>
                      <button type="button" onClick={() => void copyText(message.content, index)} className="rounded px-1 text-xl leading-none text-neutral-300 hover:text-white" aria-label={copiedMessage === index ? "Copied" : "Copy message"} title={copiedMessage === index ? "Copied" : "Copy message"}>{copiedMessage === index ? "✓" : "⧉"}</button>
                      <button
                        type="button"
                        onClick={() => void generateVoiceReply(getVoiceContent(message), index)}
                        disabled={voiceReplyLoading === index}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-neutral-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                        aria-label={voiceReplyLoading === index ? "Generating voice" : "Listen to reply"}
                        aria-busy={voiceReplyLoading === index}
                        title="Listen to reply"
                      >
                        {voiceReplyLoading === index ? (
                          <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <>
                            <Volume2 size={14} aria-hidden="true" />
                            Listen
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => editMessage(message, index)} className="rounded px-1 text-xl leading-none text-neutral-300 hover:text-white" aria-label="Edit message" title="Edit message">✎</button>
                  )}
                </div>
                )}
                  {message.pendingAction && (
                    <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-sm">
                      <p className="font-medium text-amber-100">
                        {message.pendingAction.type === "documentero.generate_document" ||
                        message.pendingAction.type === "office_word.create_document" ||
                        message.pendingAction.type === "office_word.edit_document" ||
                        message.pendingAction.type === "excel.create_workbook" ||
                        message.pendingAction.type === "excel.edit_workbook" ||
                        message.pendingAction.type === "powerpoint.create_presentation" ||
                        message.pendingAction.type === "powerpoint.edit_presentation"
                          ? "Generate this document?"
                          : "Run these connected-app actions?"}
                      </p>
                      <ul className="mt-2 space-y-3 text-neutral-300">
                        {message.pendingAction.actions.map((action, actionIndex) => (
                          <li key={`${action.toolSlug}-${actionIndex}`} className="rounded-md bg-neutral-900/70 p-2">
                            <p className="text-xs font-medium text-neutral-200">{action.description}</p>
                            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-4 text-neutral-400">
                              {JSON.stringify(action.arguments, null, 2)}
                            </pre>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => confirmPendingAction(index)}
                          disabled={confirmingActionId === message.pendingAction.id}
                          className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 disabled:opacity-50"
                        >
                          {confirmingActionId === message.pendingAction.id
                            ? "Working..."
                            : message.pendingAction.type === "documentero.generate_document" ||
                              message.pendingAction.type === "office_word.create_document" ||
                            message.pendingAction.type === "office_word.edit_document" ||
                            message.pendingAction.type === "excel.create_workbook" ||
                            message.pendingAction.type === "excel.edit_workbook" ||
                            message.pendingAction.type === "powerpoint.create_presentation" ||
                            message.pendingAction.type === "powerpoint.edit_presentation"
                            ? "Create file"
                              : "Confirm and run"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setMessages((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, pendingAction: undefined } : item))}
                          disabled={confirmingActionId === message.pendingAction.id}
                          className="rounded-md border border-neutral-600 px-3 py-1.5 text-xs text-neutral-200 hover:bg-neutral-700 disabled:opacity-50"
                        >
                          Not now
                        </button>
                      </div>
                    </div>
                  )}
                {voiceReplyError?.index === index &&
                  voiceReplyError.historyId === activeHistoryId &&
                  voiceReplyError.content === getVoiceContent(message) && (
                  <p className="mt-2 text-xs text-rose-300" role="alert">{voiceReplyError.message}</p>
                )}
                {typeof message.createdAt === "number" &&
                  Number.isFinite(new Date(message.createdAt).getTime()) && (
                  <time
                    dateTime={new Date(message.createdAt).toISOString()}
                    className={`block max-h-0 translate-y-[-0.25rem] overflow-hidden text-xs text-neutral-500 opacity-0 transition-[max-height,opacity,transform] duration-200 ease-out group-hover:max-h-6 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:max-h-6 group-focus-within:translate-y-0 group-focus-within:opacity-100 motion-reduce:transition-none ${
                      message.role === "user" ? "text-right" : ""
                    }`}
                  >
                    {new Date(message.createdAt).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                )}
              </div>
            ))}

            {loading && (
              <div
                ref={isThinking ? thinkingStatusRef : null}
                className="mr-auto flex min-h-24 w-full max-w-[85%] items-center justify-start gap-3 py-4 [overflow-wrap:anywhere]"
                role="status"
                aria-label={isGeneratingImage
                  ? `Estimated image generation progress: ${imageGenerationProgress}%`
                  : researchSites.length > 0
                    ? `Researching ${researchSites.length} websites; Grod is thinking`
                    : "Grod is thinking"}
              >
                {activeAgent === "teller" && researchSites.length > 0 && (
                  <div
                    className="flex max-w-[55%] shrink-0 flex-wrap items-center gap-1.5"
                    aria-hidden="true"
                  >
                    {researchSites.map((site, index) => (
                      <span
                        key={site}
                        className="research-favicon"
                        style={{ animationDelay: `${index * 180}ms` }}
                      >
                        <ResearchSiteIcon site={site} />
                      </span>
                    ))}
                  </div>
                )}
                {isGeneratingImage ? (
                  <div className="image-generation-loader">
                    <div className="image-generation-screen" aria-hidden="true">
                      <span className="image-generation-screen__dots">
                        {Array.from({ length: 121 }, (_, index) => (
                          <span
                            className="image-generation-screen__dot"
                            key={index}
                            style={{
                              animationDelay: `${(index % 11) * 70 + Math.floor(index / 11) * 45}ms`,
                            }}
                          />
                        ))}
                      </span>
                    </div>
                    <span className="image-generation-progress" aria-hidden="true">
                      {imageGenerationProgress}%
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <NeutronStarLoader />
                    <AgentThinkingTasks
                      currentTask={thinkingTaskIndex}
                      isCoding={activeAgent === "code"}
                      thinkMode={activeThinkMode}
                      codeGenerationStatus={
                        activeHistoryId
                          ? codeGenerationStatusByHistory[activeHistoryId]
                          : undefined
                      }
                      decisionThinkingState={
                        activeHistoryId
                          ? decisionThinkingByHistory[activeHistoryId]
                          : undefined
                      }
                    />
                  </div>
                )}
              </div>
            )}

          </div>
        </div>

        <div className={`${isMainAgentWelcome ? "shrink-0" : "sticky bottom-0 z-20"} px-2 py-1.5 sm:bottom-3 sm:px-6 sm:py-3`}>
          <div className="relative mx-auto w-full min-w-0 max-w-3xl">
            {showScrollDown && !loading && !isMainAgentWelcome && (
              <button
                type="button"
                onClick={() => messagesScrollRef.current?.scrollTo({
                  top: messagesScrollRef.current.scrollHeight,
                  behavior: "smooth",
                })}
                className="absolute bottom-full left-1/2 mb-2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900 text-neutral-200 shadow-lg hover:bg-neutral-800"
                aria-label="Scroll to latest message"
                title="Scroll to latest message"
              >
                <ChevronDown size={18} aria-hidden="true" />
              </button>
            )}
            <div className="rounded-3xl border border-neutral-800 bg-neutral-900/95 p-1.5 transition-colors focus-within:border-neutral-600 shadow-[0_16px_48px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-2">
                {showImageLoginPrompt && authReady && !hasSession && (
                  <div className="mb-1 flex items-center gap-3 rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/30 px-3 py-2.5" role="alert">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-neutral-100">Sign in to generate or edit images</p>
                      <p className="mt-0.5 text-xs text-neutral-400">Your image request requires an account.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => loginWithRedirect({ appState: { returnTo: "/chat" } })}
                      className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200"
                    >
                      Log in
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resumeImageRequestAfterLoginRef.current = false;
                        sessionStorage.removeItem(PENDING_IMAGE_REQUEST_KEY);
                        setShowImageLoginPrompt(false);
                      }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-800 hover:text-white"
                      aria-label="Dismiss login prompt"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                )}
                {pendingFile && (
                  <div className="mb-1 flex min-w-0 items-center gap-2 px-3 pt-1 text-xs text-neutral-300">
                    <Paperclip size={14} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{pendingFile.name}</span>
                    <button
                      type="button"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-800 hover:text-white"
                      onClick={() => setPendingFile(null)}
                      aria-label="Remove attachment"
                      title="Remove attachment"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                )}
                {hasPromptSelection && <div className="px-2 pt-1">
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const shouldExpand = !isFormattingToolbarExpanded;
                      setIsFormattingToolbarExpanded(shouldExpand);
                      if (!shouldExpand) {
                        setIsPromptTextMenuOpen(false);
                        setIsPromptLinkEditorOpen(false);
                      }
                    }}
                    aria-expanded={isFormattingToolbarExpanded}
                    aria-controls="prompt-formatting-toolbar"
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-neutral-400 transition hover:bg-neutral-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
                    aria-label="Text formatting"
                    title="Text formatting"
                  >
                    <Type size={15} aria-hidden="true" />
                    <ChevronDown
                      size={13}
                      className={`transition-transform duration-200 ${isFormattingToolbarExpanded ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    id="prompt-formatting-toolbar"
                    aria-hidden={!isFormattingToolbarExpanded}
                    inert={!isFormattingToolbarExpanded}
                    className={`origin-top-left overflow-hidden transition-[max-height,opacity,transform] duration-200 ease-out ${
                      isFormattingToolbarExpanded
                        ? "mt-1 max-h-40 scale-y-100 opacity-100"
                        : "pointer-events-none max-h-0 scale-y-95 opacity-0"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1 py-1">
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => wrapSelectedPromptText("**")}
                        disabled={!hasPromptSelection || loading}
                        aria-label="Bold selected text"
                        title="Bold"
                        className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Bold size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => wrapSelectedPromptText("*")}
                        disabled={!hasPromptSelection || loading}
                        aria-label="Italicize selected text"
                        title="Italics"
                        className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Italic size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setPromptLinkError("");
                          setIsPromptLinkEditorOpen((open) => !open);
                        }}
                        disabled={!hasPromptSelection || loading}
                        aria-label="Add link to selected text"
                        title="Link"
                        className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Link2 size={16} aria-hidden="true" />
                      </button>
                      <div className="relative">
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => setIsPromptTextMenuOpen((open) => !open)}
                          disabled={!hasPromptSelection || loading}
                          aria-haspopup="menu"
                          aria-expanded={isPromptTextMenuOpen}
                          className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-neutral-300 transition hover:bg-neutral-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Text
                          <ChevronDown size={13} aria-hidden="true" />
                        </button>
                        {isPromptTextMenuOpen && (
                          <div
                            role="menu"
                            aria-label="Text format"
                            className="absolute left-0 top-9 z-40 w-44 rounded-xl border border-neutral-700 bg-neutral-900 p-1 shadow-xl"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => formatSelectedPromptLines("paragraph")}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800"
                            >
                              <Pilcrow size={15} aria-hidden="true" />
                              Paragraph
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => formatSelectedPromptLines("numbered")}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800"
                            >
                              <ListOrdered size={15} aria-hidden="true" />
                              Numbered list
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => formatSelectedPromptLines("bulleted")}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800"
                            >
                              <List size={15} aria-hidden="true" />
                              Bulleted list
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {isPromptLinkEditorOpen && (
                      <div className="flex flex-wrap items-start gap-2 py-1">
                        <div className="min-w-[12rem] flex-1">
                          <input
                            type="url"
                            value={promptLinkUrl}
                            onChange={(event) => setPromptLinkUrl(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                applyPromptLink();
                              }
                              if (event.key === "Escape") setIsPromptLinkEditorOpen(false);
                            }}
                            placeholder="https://example.com"
                            aria-label="Link URL"
                            className="h-8 w-full select-text rounded-md border border-neutral-700 bg-neutral-950 px-2 text-xs text-white outline-none placeholder:text-neutral-500 focus:border-sky-400"
                          />
                          {promptLinkError && <p className="mt-1 text-xs text-rose-300" role="alert">{promptLinkError}</p>}
                        </div>
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={applyPromptLink}
                          className="h-8 rounded-md bg-sky-400 px-3 text-xs font-medium text-neutral-950 hover:bg-sky-300"
                        >
                          Apply link
                        </button>
                      </div>
                    )}
                  </div>
                </div>}
                <div className="flex min-w-0 items-end gap-1 sm:gap-2">
                <div className="relative order-1 shrink-0 self-end" data-popover>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={!hasSession || loading}
                    onChange={handleFileSelection}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                    className="hidden"
                    disabled={!hasSession || loading}
                    onChange={handleFileSelection}
                  />
                  <button
                    type="button"
                    onClick={() => setIsAttachmentMenuOpen((open) => !open)}
                    disabled={!hasSession || loading}
                    className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:h-11 sm:w-11 ${
                      isAttachmentMenuOpen
                        ? "bg-neutral-800"
                        : "hover:bg-neutral-800"
                    } border-0 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-500`}
                    aria-label="Open composer actions"
                    aria-haspopup="menu"
                    aria-expanded={isAttachmentMenuOpen}
                    title={hasSession ? "Composer actions" : "Log in to attach files"}
                  >
                    <X size={20} className="rotate-45 text-neutral-300" aria-hidden="true" />
                  </button>
                  {isAttachmentMenuOpen && hasSession && (
                    <div className="absolute bottom-12 left-0 z-30 w-64 rounded-xl border border-neutral-700 bg-neutral-900 p-1 shadow-xl" role="menu" aria-label="Composer actions">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAttachmentMenuOpen(false);
                          photoInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 transition hover:bg-neutral-800"
                      >
                        <ImagePlus size={16} aria-hidden="true" />
                        Attach a photo
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAttachmentMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 transition hover:bg-neutral-800"
                      >
                        <Paperclip size={16} aria-hidden="true" />
                        Upload a file
                      </button>
                      <div className="my-1 border-t border-neutral-800" role="separator" />
                      {PROMPT_SUGGESTIONS.map((prompt) => {
                        const Icon = prompt.icon;
                        const isUnavailable = prompt.action === "code" && activeAgent !== "teller";
                        return (
                          <button
                            key={prompt.action}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              recordPromptUndo();
                              setSelectedPromptAction(prompt.action);
                              setSelectedImageTemplatePrompt(null);
                              setSelectedWriteTemplatePrompt(null);
                              setInput("");
                              setIsAttachmentMenuOpen(false);
                              promptSelectionRef.current = { start: 0, end: 0 };
                              requestAnimationFrame(() => {
                                const textarea = promptInputRef.current;
                                textarea?.focus();
                                textarea?.setSelectionRange(0, 0);
                              });
                            }}
                            disabled={loading || isUnavailable}
                            title={isUnavailable ? "Code writing is only available in the primary agent" : undefined}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-200 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Icon
                              size={16}
                              className={PROMPT_ACTION_ICON_COLORS[prompt.action]}
                              aria-hidden="true"
                            />
                            {prompt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {isRecording || isTranscribing ? (
                  <div
                    className="order-3 flex h-10 min-w-0 flex-1 items-center gap-2 px-1 text-sm text-neutral-300 sm:h-11 sm:gap-3 sm:px-2"
                    role="status"
                    aria-live="polite"
                  >
                    {isRecording ? (
                      <>
                        <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
                        <span className="shrink-0">Recording</span>
                        <span className="flex h-7 min-w-0 flex-1 items-center justify-center gap-1" aria-label="Audio recording in progress">
                          {[0.3, 0.55, 0.8, 0.45, 1, 0.65, 0.4, 0.75, 0.5].map((height, index) => (
                            <span
                              key={index}
                              className="voice-audio-bar"
                              style={{ height: `${height * 100}%`, animationDelay: `${index * 90}ms` }}
                            />
                          ))}
                        </span>
                      </>
                    ) : (
                      <span>Transcribing audio...</span>
                    )}
                  </div>
                ) : (
                  <textarea
                    ref={promptInputRef}
                    rows={1}
                    className="order-3 max-h-[45dvh] min-h-10 min-w-0 flex-1 resize-none select-text overflow-y-auto bg-transparent px-1 py-2 text-sm leading-5 text-white outline-none placeholder:text-neutral-500 sm:max-h-[45vh] sm:min-h-11 sm:px-2 sm:py-3"
                    placeholder={
                      selectedPromptAction === "code"
                        ? "Describe the code you want to write..."
                        : selectedPromptAction
                          ? "Complete your prompt..."
                          : "Ask Grod anything..."
                    }
                    value={input}
                    onChange={(event) => {
                      const nextInput = event.target.value;
                      updatePromptInput(nextInput);
                      resizePromptInput(event.currentTarget);
                      if (selectedImageTemplatePrompt && !nextInput.includes(selectedImageTemplatePrompt)) {
                        setSelectedImageTemplatePrompt(null);
                      }
                      if (selectedWriteTemplatePrompt && !nextInput.includes(selectedWriteTemplatePrompt)) {
                        setSelectedWriteTemplatePrompt(null);
                      }
                      promptSelectionRef.current = {
                        start: event.currentTarget.selectionStart,
                        end: event.currentTarget.selectionEnd,
                      };
                      setHasPromptSelection(false);
                      setIsFormattingToolbarExpanded(false);
                      setIsPromptTextMenuOpen(false);
                      setIsPromptLinkEditorOpen(false);
                    }}
                    onSelect={(event) => rememberPromptSelection(event.currentTarget)}
                    onMouseUp={(event) => rememberPromptSelection(event.currentTarget)}
                    onKeyUp={(event) => rememberPromptSelection(event.currentTarget)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
                        e.preventDefault();
                        undoPromptEdit();
                        return;
                      }
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void sendMessage();
                      }
                    }}
                    aria-label="Message Grod"
                  />
                )}

                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  disabled={(!hasSession && !isRecording) || loading || isStartingRecording || isTranscribing}
                  className={`order-4 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400 sm:h-11 sm:w-11 ${isRecording ? "bg-red-500 text-white hover:bg-red-400" : "text-neutral-300 hover:bg-neutral-800 hover:text-white"}`}
                  aria-label={isStartingRecording ? "Starting microphone" : isRecording ? "Stop recording" : "Transcribe voice input"}
                  title={isStartingRecording ? "Starting microphone" : isRecording ? "Stop recording" : "Transcribe voice input"}
                  aria-pressed={isRecording}
                >
                  {isStartingRecording
                    ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
                    : <Mic size={20} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={() => setThinkMode((enabled) => !enabled)}
                  disabled={loading}
                  className={`order-5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:h-11 sm:w-11 ${
                    activeThinkMode
                      ? "bg-sky-400 text-neutral-950 shadow-[0_0_16px_rgba(56,189,248,0.35)] hover:bg-sky-300"
                      : "text-neutral-300 hover:bg-neutral-800 hover:text-white"
                  }`}
                  aria-label="Think mode"
                  aria-pressed={activeThinkMode}
                  title="Think responses use two chats. It is also enabled automatically for very complex prompts when two chats are available."
                >
                  <BrainCircuit size={21} strokeWidth={1.8} className="rotate-90" aria-hidden="true" />
                </button>
                <div className="order-6">
                  <AnamCallButton />
                </div>
                <button
                  type="button"
                  onClick={() => loading ? stopActiveRequest() : void sendMessage()}
                  disabled={!loading && (isTranscribing || isImageTemplateLoading || (!input.trim() && !selectedImageTemplatePrompt && !pendingFile))}
                  className={`order-7 flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400 sm:h-11 sm:w-11 ${loading ? "bg-blue-600 text-white hover:bg-blue-500" : "bg-white text-neutral-950 hover:bg-neutral-200"}`}
                  aria-label={loading ? (isGeneratingImage ? "Stop image generation" : "Stop response") : "Send message"}
                  title={loading ? (isGeneratingImage ? "Stop image generation" : "Stop response") : "Send message"}
                >
                  {loading
                    ? <Square size={18} strokeWidth={3} fill="currentColor" aria-hidden="true" />
                    : <ArrowUp size={21} strokeWidth={2.5} aria-hidden="true" />}
                </button>
                </div>
                {selectedPrompt && (
                  <div className="mb-1 flex items-center gap-2 px-3 pt-1">
                    <span className="inline-flex items-center gap-2 rounded-full border border-neutral-600 bg-neutral-800 px-3 py-1 text-xs font-medium text-neutral-200">
                      <selectedPrompt.icon
                        size={14}
                        className={PROMPT_ACTION_ICON_COLORS[selectedPrompt.action]}
                        aria-hidden="true"
                      />
                      {selectedPrompt.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        recordPromptUndo();
                        setSelectedPromptAction(null);
                        setSelectedImageTemplatePrompt(null);
                        setSelectedWriteTemplatePrompt(null);
                      }}
                      disabled={loading}
                      className="rounded px-1.5 py-1 text-xs text-neutral-400 transition hover:bg-neutral-800 hover:text-white disabled:opacity-50"
                      aria-label="Remove prompt label"
                      title="Remove prompt label"
                    >
                      Remove
                    </button>
                  </div>
                )}
                {hasSession && selectedPromptAction === "image" && (
                  <section aria-label="Image prompt templates" className="mt-2 px-1">
                    <p className="mb-2 px-2 text-xs font-medium text-neutral-400">
                      {isImageTemplateLoading ? "Attaching image template…" : "Image templates"}
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {IMAGE_PROMPT_TEMPLATES.map((template) => (
                        <button
                          key={template.label}
                          type="button"
                          onClick={() => {
                            const basePrompt = selectedImageTemplatePrompt
                              ? input.replace(selectedImageTemplatePrompt, "").trim()
                              : input.trim();
                            const nextInput = [basePrompt, template.prompt].filter(Boolean).join("\n\n");
                            updatePromptInput(nextInput);
                            setSelectedImageTemplatePrompt(template.prompt);
                            void attachImageTemplate(template);
                            promptSelectionRef.current = { start: nextInput.length, end: nextInput.length };
                            requestAnimationFrame(() => {
                              const textarea = promptInputRef.current;
                              textarea?.focus();
                              textarea?.setSelectionRange(nextInput.length, nextInput.length);
                            });
                          }}
                          disabled={!hasSession || loading || isImageTemplateLoading}
                          aria-pressed={selectedImageTemplatePrompt === template.prompt}
                          className={`min-w-0 overflow-hidden rounded-xl text-left text-xs text-neutral-300 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                            selectedImageTemplatePrompt === template.prompt
                              ? "bg-neutral-800 ring-1 ring-sky-400/60"
                              : "hover:bg-neutral-800"
                          }`}
                        >
                          <img
                            src={template.thumbnail}
                            alt={template.alt}
                            className="aspect-[3/2] w-full rounded-lg object-cover"
                          />
                          <span className="block truncate px-2 py-2">{template.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {hasSession && selectedPromptAction === "write" && (
                  <section aria-label="Writing prompt templates" className="mt-2 px-1">
                    <p className="mb-1 px-2 text-xs font-medium text-neutral-400">Writing templates</p>
                    <div className="grid grid-cols-1 gap-1">
                      {WRITE_PROMPT_TEMPLATES.map((template) => (
                        <button
                          key={template.label}
                          type="button"
                          onClick={() => {
                            const basePrompt = selectedWriteTemplatePrompt
                              ? input.replace(selectedWriteTemplatePrompt, "").trim()
                              : input.trim();
                            const nextInput = [basePrompt, template.prompt].filter(Boolean).join("\n\n");
                            updatePromptInput(nextInput);
                            setSelectedWriteTemplatePrompt(template.prompt);
                            promptSelectionRef.current = { start: nextInput.length, end: nextInput.length };
                            requestAnimationFrame(() => {
                              const textarea = promptInputRef.current;
                              textarea?.focus();
                              textarea?.setSelectionRange(nextInput.length, nextInput.length);
                            });
                          }}
                          disabled={!hasSession || loading}
                          aria-pressed={selectedWriteTemplatePrompt === template.prompt}
                          className={`flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left text-sm text-neutral-200 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed disabled:opacity-50 ${
                            selectedWriteTemplatePrompt === template.prompt
                              ? "bg-neutral-800 text-white"
                              : "hover:bg-neutral-800"
                          }`}
                        >
                          {template.label}
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                {speechError && <p className="px-3 pt-2 text-xs text-rose-300" role="alert">{speechError}</p>}
            </div>
            <p className="mt-1.5 px-3 text-center text-xs text-neutral-500">
              Grod can make mistakes. Check important information.{" "}
              {hasSession
                ? "To save a memory, start a message with “Remember that…”"
                : "Sign in to save personal memories."}
            </p>
          </div>
        </div>
        </div>
          </>
        )}
      </main>
      {imageEditTarget && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="image-edit-dialog-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setImageEditTarget(null);
                setImageEditPrompt("");
              }
            }}
            className="flex h-fit w-fit max-h-[calc(100dvh_-_2rem)] max-w-[calc(100vw_-_2rem)] flex-col overflow-y-auto rounded-2xl border border-white/10 bg-neutral-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <h2 id="image-edit-dialog-title" className="text-sm font-semibold text-white">Edit image</h2>
              <button
                type="button"
                onClick={() => {
                  setImageEditTarget(null);
                  setImageEditPrompt("");
                }}
                className="flex h-9 w-9 items-center justify-center rounded-full text-neutral-300 transition hover:bg-white/10 hover:text-white"
                aria-label="Close image editor"
                title="Close"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="flex shrink-0 items-center justify-center overflow-hidden p-2 sm:p-4">
              <img
                src={imageEditTarget.imageUrl}
                alt={imageEditTarget.imageDescription || "Image selected for editing"}
                className="block h-auto w-auto max-h-[calc(100dvh_-_15rem)] max-w-[calc(100vw_-_3rem)] object-contain"
              />
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitImageEdit();
              }}
              className="shrink-0 border-t border-white/10 p-4"
            >
              <label htmlFor="image-edit-prompt" className="mb-2 block text-xs font-medium text-neutral-300">
                Describe the changes you want
              </label>
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  id="image-edit-prompt"
                  type="text"
                  autoFocus
                  value={imageEditPrompt}
                  onChange={(event) => setImageEditPrompt(event.target.value)}
                  placeholder="What would you like to change?"
                  className="h-12 min-w-0 flex-1 select-text rounded-full border border-neutral-700 bg-neutral-950 px-5 text-sm text-white outline-none placeholder:text-neutral-500 focus:border-sky-400"
                />
                <button
                  type="submit"
                  disabled={loading || monthlyChatCount >= usageLimit || !imageEditPrompt.trim()}
                  className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-500 px-5 text-sm font-semibold text-white transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Pencil size={16} aria-hidden="true" />
                  Generate edit
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
