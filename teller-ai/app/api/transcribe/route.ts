import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth0-auth";
import {
  getCloudflareAIConfig,
  isCloudflareAIConfigured,
} from "@/lib/cloudflare-ai";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
function detectAudioFormat(audio: File, bytes: Buffer) {
  const mimeType = audio.type.split(";")[0].trim().toLowerCase();
  const filename = audio.name.toLowerCase();

  if (
    (bytes.length >= 12 &&
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WAVE") ||
    ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave", "audio/x-pn-wav"].includes(mimeType) ||
    filename.endsWith(".wav")
  ) {
    return "wav";
  }

  if (
    (bytes.length >= 3 && bytes.toString("ascii", 0, 3) === "ID3") ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ||
    ["audio/mpeg", "audio/mp3", "audio/x-mpeg", "audio/x-mp3"].includes(mimeType) ||
    filename.endsWith(".mp3")
  ) {
    return "mp3";
  }

  return null;
}

export async function POST(request: Request) {
  if (!(await getAuthenticatedUserId(request))) {
    return NextResponse.json({ error: "Sign in to use voice input." }, { status: 401 });
  }

  if (!isCloudflareAIConfigured()) {
    return NextResponse.json({ error: "Voice transcription is not configured." }, { status: 503 });
  }
  const cloudflareConfig = getCloudflareAIConfig();

  let audio: FormDataEntryValue | null;
  try {
    audio = (await request.formData()).get("audio");
  } catch {
    return NextResponse.json({ error: "The audio recording could not be read." }, { status: 400 });
  }

  if (!(audio instanceof File) || audio.size === 0) {
    return NextResponse.json({ error: "Record a message before sending." }, { status: 400 });
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "The recording is too large. Keep it under 20 MB." }, { status: 413 });
  }

  let audioBytes: Buffer;
  try {
    audioBytes = Buffer.from(await audio.arrayBuffer());
  } catch (error) {
    console.error("Could not read transcription audio:", error);
    return NextResponse.json({ error: "The audio recording could not be read." }, { status: 400 });
  }

  const audioFormat = detectAudioFormat(audio, audioBytes);
  if (!audioFormat) {
    return NextResponse.json({ error: "Cloudflare transcription supports WAV and MP3 audio." }, { status: 415 });
  }

  try {
    const response = await fetch(cloudflareConfig.runUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cloudflareConfig.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: cloudflareConfig.transcriptionModel,
        input: { audio: Array.from(audioBytes) },
      }),
    });

    const result: unknown = await response.json();
    const resultRecord = typeof result === "object" && result !== null && !Array.isArray(result)
      ? result as Record<string, unknown>
      : {};
    const nestedResult = typeof resultRecord.result === "object" &&
        resultRecord.result !== null &&
        !Array.isArray(resultRecord.result)
      ? resultRecord.result as Record<string, unknown>
      : resultRecord;
    const errors = Array.isArray(resultRecord.errors) ? resultRecord.errors : [];
    const providerError = errors.find((entry) => (
      typeof entry === "object" &&
      entry !== null &&
      !Array.isArray(entry) &&
      typeof (entry as Record<string, unknown>).message === "string"
    ));
    const providerErrorMessage = providerError &&
      typeof (providerError as Record<string, unknown>).message === "string"
      ? (providerError as Record<string, unknown>).message as string
      : "";
    if (!response.ok || resultRecord.success === false) {
      console.error("Cloudflare transcription error:", providerErrorMessage || response.status);
      if (/more credits|can only afford/i.test(providerErrorMessage)) {
        return NextResponse.json(
          { error: "Cloudflare could not process this recording. Try a shorter recording and try again." },
          { status: 402 },
        );
      }
      return NextResponse.json({ error: "Transcription failed. Please try again." }, { status: 502 });
    }

    const transcription = nestedResult.text;
    if (typeof transcription !== "string" || !transcription.trim()) {
      return NextResponse.json({ error: "No speech was detected. Try speaking again." }, { status: 422 });
    }
    if (/\bplease provide\b/i.test(transcription) && /\b(audio|recording|speech)\b/i.test(transcription)) {
      return NextResponse.json(
        { error: "The model did not detect the recording. Tap the microphone, speak, and stop the recording to try again." },
        { status: 422 },
      );
    }

    return NextResponse.json({ transcription: transcription.trim() });
  } catch (error) {
    console.error("Audio transcription request failed:", error);
    return NextResponse.json({ error: "Transcription failed. Please try again." }, { status: 502 });
  }
}