import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import { callCloudflareModel } from "@/lib/cloudflare-ai";
import { synthesizeWithOpenRouter } from "@/lib/openrouter-tts";
import { getSharedVoicePrompt, seedSharedVoicePromptIfMissing } from "@/lib/postgres";
import { formatTextForSpeech, splitTextForSpeech } from "@/lib/voice-format";
import { parseWav, validateReferenceWav } from "@/lib/voice-prompt";

export const runtime = "nodejs";

const MAX_SPEECH_TEXT_LENGTH = 2500;
const MAX_REFERENCE_AUDIO_BYTES = 10 * 1024 * 1024;

function createAudioResponse(audio: Buffer, mediaType: "audio/mpeg" | "audio/wav", segmentDurations: number[]) {
  return new Response(new Blob([Uint8Array.from(audio)], { type: mediaType }), {
    headers: {
      "Content-Type": mediaType,
      "Cache-Control": "no-store",
      "X-TTS-Segment-Durations": segmentDurations.join(","),
    },
  });
}

function getWavDuration(wavBytes: Buffer) {
  const wav = parseWav(wavBytes);
  if (!wav || !wav.sampleRate || !wav.channels || !wav.bitsPerSample) {
    throw new Error("The speech provider returned an unsupported audio format.");
  }
  const audioBytes = wav.audioChunks.reduce((total, chunk) => total + chunk.length, 0);
  return audioBytes / (wav.sampleRate * wav.channels * wav.bitsPerSample / 8);
}

async function loadSharedVoicePrompt(configuredPromptPath?: string) {
  const storedPrompt = await getSharedVoicePrompt();
  if (storedPrompt && storedPrompt.mediaData.length > 0) return storedPrompt.mediaData;
  if (!configuredPromptPath) return null;
  const promptAudio = await readFile(configuredPromptPath);
  if (!promptAudio.length) return null;
  await seedSharedVoicePromptIfMissing("voice-prompt.wav", "audio/wav", promptAudio);
  return (await getSharedVoicePrompt())?.mediaData ?? promptAudio;
}

async function getValidatedVoicePrompt(configuredPromptPath?: string) {
  const promptAudio = await loadSharedVoicePrompt(configuredPromptPath);
  if (!promptAudio) return null;
  if (promptAudio.length > MAX_REFERENCE_AUDIO_BYTES) {
    throw new Error("The configured voice sample must be under 10 MB.");
  }
  const promptWav = validateReferenceWav(promptAudio);
  if (!promptWav) {
    throw new Error("The voice sample must be 3-10 seconds, mono, 16-bit PCM WAV at 22.05 kHz or higher.");
  }
  return promptAudio;
}

export async function POST(request: Request) {
  try {
    if (!(await getAuthenticatedUserId(request))) {
      return NextResponse.json({ error: "Sign in to generate voice replies." }, { status: 401 });
    }

    const cloudflareConfigured =
      Boolean(process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) &&
      Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());
    const openRouterApiKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!cloudflareConfigured && !openRouterApiKey) {
      return NextResponse.json(
        { error: "Configure CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, or OPENROUTER_API_KEY." },
        { status: 503 },
      );
    }

    let body: { text?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Provide text to speak." }, { status: 400 });
    }
    if (typeof body.text !== "string") {
      return NextResponse.json({ error: "Provide text to speak." }, { status: 400 });
    }
    const text = formatTextForSpeech(body.text);
    if (!text) return NextResponse.json({ error: "There is no readable text in this reply." }, { status: 400 });
    if (text.length > MAX_SPEECH_TEXT_LENGTH) {
      return NextResponse.json({ error: "This reply is too long to read aloud." }, { status: 413 });
    }

    let cloudflareFailure = "Cloudflare voice generation is not configured.";
    if (cloudflareConfigured) {
      try {
        const chunks = splitTextForSpeech(text);
        const audioParts: Buffer[] = [];
        for (const chunk of chunks) {
          const result = await callCloudflareModel<{ audio?: string }>({
            text: chunk,
          }, process.env.CLOUDFLARE_TTS_MODEL?.trim() ||
            "@cf/deepgram/aura-2-en",
          AbortSignal.timeout(60_000));
          if (!result.audio) throw new Error("Cloudflare returned no speech audio.");
          audioParts.push(Buffer.from(result.audio, "base64"));
        }
        const audio = Buffer.concat(audioParts);
        const durations = chunks.map(() => 0);
        return createAudioResponse(audio, "audio/mpeg", durations);
      } catch (error) {
        cloudflareFailure = error instanceof Error ? error.message : "Cloudflare voice generation failed.";
        console.error("Cloudflare speech generation failed; trying OpenRouter fallback:", error);
      }
    }

    if (!openRouterApiKey) {
      return NextResponse.json({ error: cloudflareFailure }, { status: 502 });
    }
    try {
      const prompt = await getValidatedVoicePrompt(process.env.CLOUDFLARE_TTS_VOICE_PROMPT_PATH?.trim());
      if (!prompt) throw new Error("The shared voice sample has not been configured.");
      const audio = await synthesizeWithOpenRouter(text, openRouterApiKey, prompt);
      return createAudioResponse(audio, "audio/wav", [getWavDuration(audio)]);
    } catch (error) {
      const openRouterFailure = error instanceof Error ? error.message : "OpenRouter voice generation failed.";
      return NextResponse.json(
        { error: `${cloudflareFailure} OpenRouter fallback failed: ${openRouterFailure}` },
        { status: 502 },
      );
    }
  } catch (error) {
    console.error("Speech generation request failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Voice generation failed. Please try again." },
      { status: 500 },
    );
  }
}
