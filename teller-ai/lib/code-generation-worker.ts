import { randomUUID } from "node:crypto";
import {
  claimCodeGenerationJob,
  completeCodeGenerationJob,
  failCodeGenerationJob,
  heartbeatCodeGenerationJob,
  type CodeGenerationJob,
} from "@/lib/postgres";
import { generateCodeProject } from "@/lib/code-generation-runner";
import { getE2BApiKey } from "@/lib/e2b-sandbox";

const workerId = randomUUID();
const POLL_INTERVAL_MS = 3_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
let stopping = false;
let workerLoop: Promise<void> | null = null;
const activeJobs = new Set<Promise<void>>();

function wait(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function processJob(job: CodeGenerationJob) {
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
      verification: project.verification,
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
}

async function claimAndProcessJob() {
  const job = await claimCodeGenerationJob(workerId);
  if (!job) return false;

  const task = processJob(job).catch((error: unknown) => {
    console.error(`Code-generation job ${job.id} stopped unexpectedly:`, error);
  });
  activeJobs.add(task);
  void task.then(() => activeJobs.delete(task));
  return true;
}

async function runLoop() {
  while (!stopping) {
    try {
      const claimedJob = await claimAndProcessJob();
      if (!claimedJob && !stopping) await wait(POLL_INTERVAL_MS);
    } catch (error) {
      console.error("Code-generation worker could not claim a job:", error);
      if (!stopping) await wait(POLL_INTERVAL_MS);
    }
  }
  await Promise.all(activeJobs);
}

export function startCodeGenerationWorker() {
  if (workerLoop) return;
  if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN) {
    throw new Error("Cloudflare AI credentials are not configured for code generation.");
  }
  getE2BApiKey();
  stopping = false;
  console.info(`Code-generation worker ${workerId} started in the web process.`);
  workerLoop = runLoop()
    .catch((error: unknown) => {
      console.error("Code-generation worker stopped unexpectedly:", error);
    })
    .finally(() => {
      workerLoop = null;
    });
}

export function stopCodeGenerationWorker() {
  stopping = true;
}
