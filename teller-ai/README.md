This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

Production sign-in opens an in-app dialog and uses Auth0's popup flow with the
`google-oauth2` connection only. Enable that Google connection in Auth0 and
allow the deployed app URL as an Auth0 callback URL. Local development retains
the app's labeled local test account.

## Image generation

Primary Grope chat uses the AI SDK's `ToolLoopAgent` with Cloudflare Workers AI's OpenAI-compatible endpoint and the official Cloudflare TypeScript SDK for model execution. The route supplies request-specific tool schemas to the agent one step at a time, then validates and executes each tool itself so existing connector permissions, confirmation gates, and tool-result handling remain in force. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`; the token needs Workers AI Read and Edit permissions. Override the chat model with `CLOUDFLARE_CHAT_MODEL` (default `@cf/zai-org/glm-4.7-flash`). Conversation titles use `CLOUDFLARE_TITLE_MODEL`, tool and code decisions use `CLOUDFLARE_DECISION_MODEL`, image classification uses `CLOUDFLARE_CLASSIFIER_MODEL`, and Composio discovery uses `CLOUDFLARE_COMPOSIO_DISCOVERY_MODEL`. Specialized classifier variables fall back to their shared defaults; title generation does not use `CLOUDFLARE_CHAT_MODEL`. Image analysis uses `CLOUDFLARE_IMAGE_ANALYSIS_MODEL` (default `@cf/meta/llama-4-scout-17b-16e-instruct`), and transcription uses `CLOUDFLARE_TRANSCRIPTION_MODEL`.

AI replies include an opt-in **Listen** control that formats the reply for speech (removing Markdown and reading link labels instead of URLs). While audio plays, the current spoken text is displayed under the reply. Cloudflare's Aura TTS model is the primary speech provider, selected with `CLOUDFLARE_TTS_MODEL` (default `@cf/deepgram/aura-2-en`). If Cloudflare speech fails, the app falls back to OpenRouter's `heygen/heygen-voice-1-turbo:free` model and its shared voice sample. Set `OPENROUTER_API_KEY` to enable that fallback. TTS playback requires the user to be signed in.

The verified `orticalinkworkflow@gmail.com` manager can download a JSON export of account records stored in PostgreSQL from **Account Settings**. It includes email, name, plan, country, phone number, and the account profile's last-updated timestamp. Users are recorded when they open Account Settings; the export does not include credentials, tokens, or chat contents.

Signed-in users can permanently delete their Teller data from **Account Settings** by typing the exact account name. This removes Teller profile data, chats and media, memories, usage data, personal voice samples, saved Google connection data, and pending Composio confirmations from PostgreSQL. The Auth0 sign-in account remains active. Account deletion does not cancel a paid subscription; users must cancel billing separately.

Teller AI may make mistakes; check important information. Signed-in users can save up to 20 personal memory details by starting a chat message with “Remember that…” or adding them in Account Settings. Saved memory is included in future Grope replies when relevant. Users can review or delete saved details in Account Settings; the app does not automatically summarize or save chat history.

The chat sidebar checks saved chats for generic, malformed, or unrelated titles; repeated user messages; suspicious attachment filenames; and malformed pending tool names. Chat-title and conversation-pattern review uses the Cloudflare model selected by `CLOUDFLARE_COMPOSIO_DISCOVERY_MODEL`, falling back to `CLOUDFLARE_CLASSIFIER_MODEL` and the shared chat model. The title and chat text are sent to Cloudflare for review; filename and tool-name format checks remain local. Flagged titles are regenerated from the first two user messages, and **Audit saved chats** reviews saved history on demand.

The chat API validates the complete structured tool-call batch against the tools dynamically available in that request, including Parallel, Office Word, Excel MCP, Documentero, and Composio MCP tools. It strips pseudo `<tool_code>` blocks from assistant text and tool arguments, and retries invalid model output and transient generation failures. Error-shaped replies are regenerated up to two times; completed tool actions are not repeated during reply recovery.

Signed-in chat anomaly and error findings are stored without message contents and shown in **Account Settings → Chat anomaly and error reports** for verified accounts `zithaworkflow@gmail.com`, `spaceflightworkflow@gmail.com`, and `starhyperlinkworkflow@gmail.com` by default. Configure `ANOMALY_REVIEWER_EMAILS` as a comma-separated list to replace the defaults, or use `ANOMALY_REVIEWER_EMAIL` to override the primary manager while retaining the other defaults. Signed-in users can also submit a manual report from Account Settings; their title, details, and account identity are shared with the anomaly managers, without attaching chat history. The inbox refreshes every 30 seconds; managers can clear reports, and a cleared chat is reopened if a later check still finds an issue. Set reviewer variables in the deployment environment as well as `.env` when deploying.

Image generation uses only Cloudflare Workers AI's FLUX.2 Klein 4B model (`@cf/black-forest-labs/flux-2-klein-4b`); the model is fixed and cannot be overridden. Set the server-only `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` values; the token needs Workers AI Read and Edit permissions. Cloudflare classifies each text prompt as image-only, mixed image-and-chat, or chat-only, and FLUX.2 generates requested images. Mixed requests continue through chat after image generation so other requested tasks are handled too. Generated images default to 1024 × 1024. Before an image is saved or presented as complete, the configured Cloudflare image-analysis model verifies that it contains a visible result and follows the requested change, using the reference image when one is provided. Users can request edits or ask for another variation in the same conversation, and the app uses the latest generated image as the reference. Generated images can be attached to a later message. JPEG, PNG, and WebP uploads up to 3 MB are analyzed when the prompt asks a question and used as reference images when the prompt asks for an edit. Reference images are resized to fit within 511 × 511 pixels for FLUX.2 Klein.

Teller AI can use Parallel's remote MCP server for web search, page fetch, web research, structured web decisions, and image search in regular chats. Image search results appear as linked thumbnails with source pages. For signed-in, saved chats, up to 12 search images per search are normalized and cached in PostgreSQL; each image is capped at 512 KB and each chat at 24 MB/48 images. Cached search images can be downloaded or attached to a later message, and are deleted when their chat is deleted. Requests without a key use the fast mode. The server is available without a key at lower rate limits; set the optional server-only `PARALLEL_API_KEY` to enable authenticated access, including `web_research`. Authenticated requests are billed to the Parallel account. Retrieved web content is treated as untrusted input. Configure the key in the deployment environment and do not expose it through `NEXT_PUBLIC_*` variables.

## App integrations

### Downloadable code projects

For code requests that select the code workflow, the Cloudflare decision model decides whether to automatically generate and verify a complete project or show code in chat first. Requests classified as code help, ambiguous decisions, or classifier failures show code first; those responses keep the **Create project ZIP** action for the user to select. Automatic builds and manually requested ZIP builds use Cloudflare chat completions and E2B's core JavaScript SDK (`e2b`) to run generated code in an isolated sandbox. ZIP builds have no daily tier quota and do not consume the monthly chat allowance. Set server-only `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `E2B_API_KEY`, and `DATABASE_URL` on the web service. The web process starts a queue consumer when the first project is requested, so a separate background worker service is not required. Eligible jobs run concurrently with no global job cap; PostgreSQL enforces up to four active jobs per user and eight per chat history across production instances. Project sandboxes allow internet access for dependency installation and have a one-hour timeout. Custom MCP tools have been removed; their saved tools, pending actions, and sandbox records are deleted when the application initializes its PostgreSQL schema. The code agent uses `CLOUDFLARE_CHAT_MODEL` by default; optionally override it with `CLOUDFLARE_CODE_MODEL`. Static projects include their pages, assets, documentation, and deployment metadata in the archive; their project cards note that npm checks are not required. Application project cards list the checks that actually passed, including npm tests, lint, build, and typecheck when run. Application projects are packaged only after tests and a build/typecheck pass. If the model finishes without requesting packaging, the worker creates the archive automatically when the project files and required checks are complete. Generation is queued in PostgreSQL so the user's HTTP request does not need to remain open while files are generated or web-app commands run. The web process supports long-running install and build commands and reclaims jobs whose worker lease expires. Generated ZIPs are saved to the signed-in user's **File history** for regular chats and can be downloaded or deleted there. ZIP previews are not supported, and generation is unavailable in Incognito chats.

The **Tools** page in chat lists Composio app connectors and lets signed-in users connect their own accounts. Configure `NEXT_PUBLIC_AUTH0_DOMAIN`, `NEXT_PUBLIC_AUTH0_CLIENT_ID`, and (when using JWT audience validation) `NEXT_PUBLIC_AUTH0_AUDIENCE`; the server uses the verified Auth0 `sub` as the Composio user ID, so do not set a shared `AUTH0_USER_ID`. Set the server-only `COMPOSIO_API_KEY` to a Composio project API key with session management and session tool execution enabled. Add the deployed `/chat` URL as an allowed Composio connection callback. Users must explicitly choose a connector and approve its OAuth consent; signing into Teller with Google does not grant Google Drive/Gmail access automatically. Connector installations are scoped to the authenticated user and are available across all agent modes and new chats for that user. Teller creates a Composio session and exposes discovery tools when a request needs connected-app tools, so ordinary chat does not depend on Composio availability. That discovery pass uses `CLOUDFLARE_COMPOSIO_DISCOVERY_MODEL` (defaulting to `CLOUDFLARE_CLASSIFIER_MODEL`) to find connector tools; results and schemas are handed to `CLOUDFLARE_CHAT_MODEL`, which routes selected actions through `COMPOSIO_MULTI_EXECUTE_TOOL`. CyberMaps and monday.com agents retain their specialties but can use another installed connected app when the user explicitly requests it. When configured, Office Word MCP creates DOCX/PDF files and can revise uploaded or previously generated DOCX files. Excel MCP creates XLSX workbooks and edits uploaded or previously generated XLSX files; it does not export PDFs. Documentero or Composio may handle other supported document requests. Account-backed destinations such as OneDrive require the user's connected app. Before any batch containing an app action not explicitly marked read-only, Teller shows the requested operations and waits for explicit confirmation. The MCP URL and headers stay on the server and are not exposed to the browser.

The **Code Fixer** is available only to verified anomaly managers (`zithaworkflow@gmail.com`, `spaceflightworkflow@gmail.com`, and `starhyperlinkworkflow@gmail.com` by default) through **Account Settings → Chat anomaly and error reports → Fix with Code Fixer**. It receives only the selected open report's title and finding details, not the reporter's chat messages. It uses the manager's connected GitHub account through Composio and is restricted to `sizwezitha/teller`. It can inspect that repository and propose changes only on `codefix/*` branches created from `grope-v1`; file writes and pull requests targeting `grope-v1` require explicit confirmation. It cannot change the base branch, merge pull requests, clear reports, or access other repositories. Sign in, install and connect the GitHub connector on the Tools page, and configure `COMPOSIO_API_KEY` before using it. The anomaly report remains open until the manager clears it after reviewing the fix.

Document generation uses the official `@documentero/mcp` stdio server as the primary provider when `DOCUMENTERO_API_KEY` is configured on the server. Optionally set `DOCUMENTERO_BASE_URL`; it defaults to `https://app.documentero.com/api` (Documentero's development endpoint is `https://documentero-dev.web.app/api`). Add suitable templates to the Documentero account: Word templates can generate DOCX or PDF, while Excel templates generate XLSX. Teller selects a matching template, reads its field schema, and fills it from the user's request; generic templates use placeholders for missing information. Documentero returns a temporary signed download URL (normally valid for about one hour) and does not save directly into the user's OneDrive. Teller never asks for a filename because Documentero's generation tool does not expose a filename argument. Every document-generation write waits for explicit confirmation. If Documentero is not configured, has no suitable template, cannot satisfy a requested app-backed destination, or a read/field lookup fails, Teller uses matching Composio actions as a fallback; account-backed destinations such as OneDrive require the user's connected app. A failure during confirmed Documentero generation is reported and the user can request a separately confirmed Composio fallback. The server-side package and MCP runtime files are included in Next.js output tracing for deployment.

For DOCX/PDF creation, and editing uploaded or generated DOCX files with [Office-Word-MCP-Server](https://github.com/GongRzhe/Office-Word-MCP-Server), install Python 3.11+ and the server package in the same runtime that runs the Next.js API. Word documents can embed uploaded, previously generated, or researched web images with captions; generated Markdown image placeholders are not added as text:

```bash
python3 -m pip install office-word-mcp-server==1.1.11
```

Set the server-only `WORD_MCP_PYTHON_COMMAND` to that Python interpreter (for example, `python3`). Teller requests confirmation before generating a new file or edited copy. Users can choose DOCX, PDF, or both; uploaded DOCX files must be no larger than 4 MB. Generated DOCX/PDF files are retained in the signed-in user's **File history** for regular chats, where they can be downloaded, DOCX files can be edited again, and files can be deleted. Incognito chats do not retain generated files. The MCP process uses an isolated temporary directory and does not edit the source DOCX in place or save to OneDrive. The app host must permit spawning the configured Python process and have the installed package available to it; setting the variable alone does not install Python or the package.

When a DOCX request includes an image or reference file, the `attach-files-to-docx` skill resolves absolute paths for the source and target, uses the Word MCP insertion tool when available, or runs `.agents/skills/attach-files-to-docx/scripts/attach_to_docx.py`. Teller never inserts raw filenames or Markdown image syntax into DOCX paragraphs and verifies `word/media/` or `word/embeddings/` before reporting success.

PPTX and XLSX requests use dedicated attachment skills. [.agents/skills/attach-files-to-pptx/SKILL.md](.agents/skills/attach-files-to-pptx/SKILL.md) handles presentation images and package-embedded reference files; [.agents/skills/attach-files-to-xlsx/SKILL.md](.agents/skills/attach-files-to-xlsx/SKILL.md) handles workbook images and package-embedded reference files. The fallback scripts verify `ppt/media/`, `ppt/embeddings/`, `xl/media/`, or `xl/embeddings/` in the resulting Office ZIP.

For Excel workbook creation and editing with [excel-mcp-server](https://github.com/haris-musa/excel-mcp-server), install Python 3.11+ and the MCP server in the app runtime:

```bash
python3 -m pip install excel-mcp-server==2.3.9
```

Set the server-only `EXCEL_MCP_COMMAND` to the installed `excel-mcp-server` executable (use its absolute path if it is not on the runtime `PATH`). Teller runs it over stdio with a temporary, workbook-only allowed directory and a 4 MB workbook limit. Workbook edits and creation require confirmation; `.xlsx` files are available in **File history** for download, further editing, or deletion. Uploaded `.xlsx` files are limited to 4 MB. The upstream server currently does not provide PDF export, so Excel MCP requests produce XLSX only. The app host must permit spawning the configured command and have the package installed in its runtime.

For PowerPoint presentation creation and editing with [Office-PowerPoint-MCP-Server](https://github.com/GongRzhe/Office-PowerPoint-MCP-Server), install Python 3.11+ and the MCP server in the app runtime:

```bash
python3 -m pip install 'mcp[cli]==1.26.0' office-powerpoint-mcp-server==2.0.7
```

Set the server-only `POWERPOINT_MCP_PYTHON_COMMAND` to the Python interpreter with these packages installed (for example, `python3`). Keep this MCP 1.x runtime separate from Excel's MCP 2.x runtime; the PowerPoint server uses the MCP 1.x `FastMCP` API. Teller creates PPTX files from generated slide titles and bullet points, and can create a revised copy from an uploaded or previously generated `.pptx` by reading its slide text. Requested attached images are embedded on dedicated slides. Revised decks are rebuilt from text and do not retain the source deck's theme or embedded images. Teller never overwrites the source presentation, and asks for confirmation before generating the new file. PPTX attachments and generated files are limited to 4 MB; presentations are limited to 30 slides. The app host must permit spawning the configured Python process and have the package available to it.

### Publish the Docker image to Docker Hub

Docker Hub stores container images; it does not run or host the app. The included `Dockerfile` installs the app and its Word, Excel, and PowerPoint MCP runtimes.

1. Create a Docker Hub repository, then create a Docker Hub access token with permission to write to it.
2. In the GitHub repository, add Actions secrets named `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`. Use the Docker Hub username and access token, not your Docker password.
3. Open **Actions → Publish Docker image → Run workflow**. Enter the image name as `yourusername/teller-ai` (lowercase, namespace/repository). The workflow builds the Dockerfile and publishes both `latest` and a commit-SHA tag.
4. Pull the published image on a machine that will run Docker:

   ```bash
   docker pull yourusername/teller-ai:latest
   docker run --env-file .env.production -p 10000:10000 -e PORT=10000 yourusername/teller-ai:latest
   ```

   Create `.env.production` on that host with the required production environment variables, including `NEXT_PUBLIC_AUTH0_DOMAIN` and `NEXT_PUBLIC_AUTH0_CLIENT_ID`. Auth0 client settings are read when the container starts, so they can be supplied here without rebuilding the image. `NEXT_PUBLIC_AUTH0_AUDIENCE` and `NEXT_PUBLIC_AUTH0_CALLBACK_URL` are optional. Do not put secrets in the image, the Docker Hub repository, or source control. Configure DNS, HTTPS, persistent database access, and any provider-specific networking on the machine or hosting service that runs the container.

For Render, create a **Docker** web service and set its **Root Directory** to `teller-ai`. The included `Dockerfile` installs Python and the PowerPoint MCP package in its own MCP 1.x virtual environment in the same container as Next.js, and sets `POWERPOINT_MCP_PYTHON_COMMAND`; no `.env.local` setting is needed in Render. Add the rest of the app's required server environment variables in the Render dashboard.

The main Grope chat is a productivity orchestrator: it can combine Parallel research with the signed-in user's discovered Composio connectors, use results to guide later steps, and report completed work separately from actions waiting for confirmation. Signed-out users can still use public Parallel research, but do not have personal app connectors or account-scoped document/file actions; Grope offers to draft document content in chat instead.

Daily image-generation limits are 5 for Free, 25 for Pro, and 30 for Business plans. Limits reset at midnight UTC. When the daily limit is reached, the chat reports that image generation is unavailable until tomorrow.

Account profiles, resized profile pictures, identity email records, and plan subscriptions are stored in PostgreSQL. Profile updates, account exports, tier updates, and PayPal subscription activation use PostgreSQL. Existing subscribers whose plan was previously stored outside PostgreSQL need their `teller_user_accounts.plan_key` migrated.

PayPal checkout uses the Live API by default. Configure `PAYPAL_CLIENT_ID` and `PAYPAL_CLIENT_SECRET` with the Live app credentials and set `PAYPAL_ENVIRONMENT=production` in the deployment environment. Set `PAYPAL_ENVIRONMENT=sandbox` only when intentionally testing with Sandbox credentials. `NEXT_PUBLIC_APP_URL` must be the deployed application URL for PayPal return and cancellation redirects.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
