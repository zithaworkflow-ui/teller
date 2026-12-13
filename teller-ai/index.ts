import 'dotenv/config';
import { Sandbox } from '@e2b/code-interpreter';

async function main() {
  if (!process.env.E2B_API_KEY) {
    throw new Error('Missing E2B_API_KEY. Add it to .env before running this script.');
  }

  const sandbox = await Sandbox.create();

  try {
    const execution = await sandbox.runCode('print("Hello from E2B Sandbox!")');
    console.log(execution.logs);

    const files = await sandbox.files.list('/');
    console.log('Files in /:', files);
  } finally {
    await sandbox.kill();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
