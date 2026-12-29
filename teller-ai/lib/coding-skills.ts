export type CodingSkillId = "nextjs" | "react" | "static-web" | "node-api" | "game";

export type CodingSkill = {
  id: CodingSkillId;
  name: string;
  instructions: string[];
};

const CODING_SKILLS: CodingSkill[] = [
  {
    id: "nextjs",
    name: "Next.js project engineering",
    instructions: [
      "Prefer Next.js App Router conventions, typed React components, and colocated route or component files.",
      "Use responsive Tailwind or the existing CSS system; do not add an extra UI framework unless the request requires it.",
      "Add focused tests for stateful behavior or API contracts, and keep npm scripts usable.",
    ],
  },
  {
    id: "react",
    name: "React project engineering",
    instructions: [
      "Use stable component boundaries, explicit props, accessible controls, and responsive layout.",
      "Separate reusable UI from stateful logic when it improves readability; avoid one-letter variables.",
      "Include a meaningful test script and keep public assets in the project rather than remote runtime dependencies.",
    ],
  },
  {
    id: "static-web",
    name: "Static web engineering",
    instructions: [
      "For a browser-only page or game, create a root index.html and supporting self-contained HTML, CSS, and JavaScript files.",
      "Do not create package.json or run npm commands for a static-only project.",
      "Use semantic HTML, keyboard-accessible interactions, responsive sizing, and local assets when possible.",
    ],
  },
  {
    id: "node-api",
    name: "Node API engineering",
    instructions: [
      "Use a small modular structure with validated inputs, predictable JSON responses, and focused error handling.",
      "Do not expose secrets or include environment files in the archive.",
      "Add testable pure functions or route tests and cover the main success and failure paths.",
    ],
  },
  {
    id: "game",
    name: "Browser game engineering",
    instructions: [
      "Use a complete game loop or event loop, clear win/loss/reset states, and keyboard and touch controls where appropriate.",
      "Keep game assets local or browser-native and make the UI remain usable at mobile and desktop sizes.",
      "Add a reset/replay control and test deterministic game-state functions when practical.",
    ],
  },
];

export function selectCodingSkills(prompt: string, sourceCode: string | null): CodingSkill[] {
  const text = `${prompt}\n${sourceCode || ""}`.toLowerCase();
  const selected = new Map<CodingSkillId, CodingSkill>();
  const add = (id: CodingSkillId) => {
    const skill = CODING_SKILLS.find((item) => item.id === id);
    if (skill) selected.set(id, skill);
  };

  if (/\bnext(?:\.js)?\b|app router/.test(text)) add("nextjs");
  if (/\breact\b|vite|tsx|jsx/.test(text)) add("react");
  if (/\bapi\b|backend|server|express|rest|graphql/.test(text)) add("node-api");
  if (/\bgame\b|puzzle|canvas|snake|tetris|chess/.test(text)) add("game");
  if (/\bstatic\b|html page|landing page|browser (?:only|game)|vanilla/.test(text) ||
      (!selected.size && /\bhtml\b|\bcss\b|\bjavascript\b/.test(text))) {
    add("static-web");
  }

  if (!selected.size) add("react");
  return [...selected.values()];
}

export function formatCodingSkills(skills: CodingSkill[]) {
  return skills.map((skill) =>
    [`Coding skill: ${skill.name}`, ...skill.instructions.map((instruction) => `- ${instruction}`)].join("\n"),
  ).join("\n");
}
