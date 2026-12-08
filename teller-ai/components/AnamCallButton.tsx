"use client";

import { createClient, type AnamClient } from "@anam-ai/js-sdk";
import { LoaderCircle, PhoneOff, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAppAuth } from "@/components/Auth0Provider";

const VIDEO_ELEMENT_ID = "anam-persona-video";

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Could not connect to the AI video call.";
}

function getResponseError(data: unknown, fallback: string) {
  if (
    typeof data === "object" &&
    data !== null &&
    "error" in data &&
    typeof data.error === "string"
  ) {
    return data.error;
  }
  return fallback;
}

export default function AnamCallButton() {
  const { getAccessTokenSilently } = useAppAuth();
  const clientRef = useRef<AnamClient | null>(null);
  const [isPreparing, setIsPreparing] = useState(true);
  const [isReady, setIsReady] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isCalling, setIsCalling] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function prepareCall() {
      try {
        const accessToken = await getAccessTokenSilently();
        const response = await fetch("/api/anam/session", {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        const data: unknown = await response.json();
        if (!response.ok) {
          throw new Error(getResponseError(data, "Could not prepare the AI video call."));
        }
        if (
          typeof data !== "object" ||
          data === null ||
          !("sessionToken" in data) ||
          typeof data.sessionToken !== "string" ||
          !data.sessionToken
        ) {
          throw new Error("The AI video service returned an invalid session token.");
        }
        if (cancelled) return;
        clientRef.current = createClient(data.sessionToken);
        setIsReady(true);
      } catch (requestError) {
        if (cancelled) return;
        console.error("Could not prepare the Anam video call:", requestError);
        setError(getErrorMessage(requestError));
      } finally {
        if (!cancelled) setIsPreparing(false);
      }
    }

    void prepareCall();

    return () => {
      cancelled = true;
      const client = clientRef.current;
      clientRef.current = null;
      if (client) {
        void client.stopStreaming().catch((stopError: unknown) => {
          console.error("Could not stop the Anam video call during cleanup:", stopError);
        });
      }
    };
  }, [getAccessTokenSilently]);

  async function toggleCall() {
    const client = clientRef.current;
    if (!client || isPreparing || isStarting || isStopping) return;

    setError("");
    if (isCalling) {
      setIsStopping(true);
      try {
        await client.stopStreaming();
        setIsCalling(false);
      } catch (stopError) {
        console.error("Could not stop the Anam video call:", stopError);
        setError(getErrorMessage(stopError));
      } finally {
        setIsStopping(false);
      }
      return;
    }

    setIsStarting(true);
    setIsCalling(true);
    try {
      await client.streamToVideoElement(VIDEO_ELEMENT_ID);
    } catch (startError) {
      console.error("Could not start the Anam video call:", startError);
      setError(getErrorMessage(startError));
      setIsCalling(false);
      try {
        await client.stopStreaming();
      } catch (stopError) {
        console.error("Could not clean up the failed Anam video call:", stopError);
      }
    } finally {
      setIsStarting(false);
    }
  }

  const buttonLabel = isPreparing
    ? "Preparing AI video call"
    : isStarting
      ? "Starting AI video call"
      : isStopping
        ? "Ending AI video call"
        : isCalling
          ? "End AI video call"
          : "Start AI video call";

  return (
    <>
      <div className="relative flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={() => void toggleCall()}
          disabled={isPreparing || isStarting || isStopping || !isReady}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-wait disabled:opacity-60 sm:h-11 sm:w-11 ${
            isCalling
              ? "bg-red-500 text-white hover:bg-red-400"
              : "border border-emerald-400/30 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
          }`}
          aria-label={buttonLabel}
          aria-pressed={isCalling}
          title={error || buttonLabel}
        >
          {isPreparing || isStarting || isStopping ? (
            <LoaderCircle size={19} className="animate-spin" aria-hidden="true" />
          ) : isCalling ? (
            <PhoneOff size={19} aria-hidden="true" />
          ) : (
            <Video size={19} aria-hidden="true" />
          )}
        </button>
        {error && (
          <span
            className="absolute bottom-full right-0 mb-2 w-52 rounded-lg border border-red-400/20 bg-neutral-900 px-3 py-2 text-xs leading-4 text-red-200 shadow-xl"
            role="status"
          >
            {error}
          </span>
        )}
      </div>

      <section
        className={`fixed bottom-24 right-3 z-[70] w-[min(90vw,24rem)] overflow-hidden rounded-2xl border border-white/10 bg-neutral-950 shadow-2xl ${
          isCalling ? "block" : "hidden"
        }`}
        aria-label="AI video call"
      >
        <video
          id={VIDEO_ELEMENT_ID}
          autoPlay
          playsInline
          className="aspect-[3/2] w-full bg-black object-cover"
        />
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <p className="text-sm text-neutral-200">
            {isStarting ? "Connecting to Grope..." : "You’re talking with Grope"}
          </p>
          <button
            type="button"
            onClick={() => void toggleCall()}
            disabled={isStarting || isStopping}
            className="rounded-full bg-red-500/15 p-2 text-red-200 transition hover:bg-red-500/25 disabled:opacity-50"
            aria-label="End AI video call"
            title="End AI video call"
          >
            <PhoneOff size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
    </>
  );
}
