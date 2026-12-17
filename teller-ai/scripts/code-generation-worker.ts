import { randomUUID } from "node:crypto";
import {
  claimCodeGenerationJob,
  completeCodeGenerationJob,
  failCodeGenerationJob,
  heartbeatCodeGenerationJob,
} from "../lib/postgres";
import { generateCodeProject } from "../lib/code-generation-runner";

const workerId = randomUUID();
const POLL_INTERVAL_MS = 3_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
let stopping = false;

process.once("SIGINT", () => {
  stopping = true;
});
process.once("SIGTERM", () => {
  stopping = true;
});

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function runJob() {
  const job = await claimCodeGenerationJob(workerId);
  if (!job) return false;

  console.info(`Processing code-generation job ${job.id}.`);
  const controller = new AbortController();
  const heartbeat = setInterval(() => {
    void heartbeatCodeGenerationJob(job.id, workerId)
      .then((active) => {
        if (!active) controller.abort(new Error("Code-generation job lease was lost."));
      })
      .catch((error: unknown) => {
        console.error(`Could not refresh code-generation job ${job.id} lease:`, error);
        controller.abort(error);
      });
  }, HEARTBEAT_INTERVAL_MS);

  try {
    const project = await generateCodeProject(job.prompt, job.sourceCode, controller.signal);
    const mediaId = await completeCodeGenerationJob({
      job,
      fileName: `code-generator:${project.projectName}.zip`,
      projectName: project.projectName,
      message: project.message,
      mediaData: Buffer.from(project.archiveBytes),
    });
    if (!mediaId) {
      console.warn(`Code-generation job ${job.id} lost its lease before the archive could be saved.`);
    } else {
      console.info(`Completed code-generation job ${job.id}.`);
    }
  } catch (error) {
    const errorMessage = error instanceof Error
      ? error.message.replace(/\s+/g, " ").trim().slice(0, 500)
      : "Project generation failed. Please try again.";
    try {
      const failed = await failCodeGenerationJob(job, errorMessage);
      if (failed) {
        console.error(`Code-generation job ${job.id} failed: ${errorMessage}`);
      } else {
        console.warn(`Code-generation job ${job.id} could not be marked failed because its lease was lost.`);
      }
    } catch (failureError) {
      console.error(`Could not save failure for code-generation job ${job.id}:`, failureError);
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

async function main() {
  if (!process.env.NVIDIA_API_KEY) throw new Error("NVIDIA_API_KEY is not configured for the code-generation worker.");
  if (!process.env.E2B_API_KEY) throw new Error("E2B_API_KEY is not configured for the code-generation worker.");
  console.info(`Code-generation worker ${workerId} started.`);
  while (!stopping) {
    try {
      const processedJob = await runJob();
      if (!processedJob && !stopping) await wait(POLL_INTERVAL_MS);
    } catch (error) {
      console.error("Code-generation worker could not claim a job:", error);
      if (!stopping) await wait(POLL_INTERVAL_MS);
    }
  }
  console.info("Code-generation worker stopped.");
}

void main().catch((error: unknown) => {
  console.error("Code-generation worker stopped unexpectedly:", error);
  process.exitCode = 1;
});
