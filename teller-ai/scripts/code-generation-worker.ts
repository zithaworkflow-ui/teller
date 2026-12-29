import {
  startCodeGenerationWorker,
  stopCodeGenerationWorker,
} from "../lib/code-generation-worker";

process.once("SIGINT", () => {
  stopCodeGenerationWorker();
});
process.once("SIGTERM", () => {
  stopCodeGenerationWorker();
});

try {
  startCodeGenerationWorker();
} catch (error) {
  console.error("Code-generation worker stopped unexpectedly:", error);
  process.exitCode = 1;
}
