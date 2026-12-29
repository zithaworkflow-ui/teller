import OpenAI from "openai";

export const codeGenerationTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "write_files",
      description: "Writes or updates multiple code files inside the isolated project workspace.",
      parameters: {
        type: "object",
        properties: {
          files: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                path: { type: "string", description: "Relative project path, such as src/index.ts" },
                content: { type: "string", description: "Full file content" },
              },
              required: ["path", "content"],
              additionalProperties: false,
            },
          },
        },
        required: ["files"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_terminal",
      description: "Runs one approved npm install, test, lint, typecheck, or build command in the project.",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            enum: [
              "npm install",
              "npm test",
              "npm run build",
              "npm run lint",
              "npm run typecheck",
              "npx tsc --noEmit",
            ],
          },
        },
        required: ["command"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "package_zip",
      description: "Packages the verified project as a downloadable ZIP archive.",
      parameters: {
        type: "object",
        properties: {
          projectName: {
            type: "string",
            description: "Short project name for the downloadable ZIP filename.",
          },
        },
        required: ["projectName"],
        additionalProperties: false,
      },
    },
  },
];
