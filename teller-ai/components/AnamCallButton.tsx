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
  const { getAccessTokenSilently, isAuthenticated } = useAppAuth();
  const clientRef = useRef<AnamClient | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isCalling, setIsCalling] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState("");
  const [spotlightMask, setSpotlightMask] = useState("");

  useEffect(() => {
    if (!isAuthenticated) return;

    let cancelled = false;

    async function prepareCall() {
      setIsPreparing(true);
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
        void client.stopStreaming()
          .catch((stopError: unknown) => {
            console.error("Could not stop the Anam video call during cleanup:", stopError);
          })
          .finally(() => {
            setIsCalling(false);
            setSpotlightMask("");
          });
      }
    };
  }, [getAccessTokenSilently, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !isCalling) return;

    const updateSpotlight = () => {
      const prompt = document.querySelector<HTMLElement>("[data-chat-user-prompt='true']");
      if (!prompt) {
        setSpotlightMask("");
        return;
      }

      const bounds = prompt.getBoundingClientRect();
      if (
        bounds.bottom <= 0 ||
        bounds.top >= window.innerHeight ||
        bounds.right <= 0 ||
        bounds.left >= window.innerWidth
      ) {
        setSpotlightMask("");
        return;
      }

      const radiusX = bounds.width / 2 + 24;
      const radiusY = bounds.height / 2 + 20;
      const centerX = bounds.left + bounds.width / 2;
      const centerY = bounds.top + bounds.height / 2;
      setSpotlightMask(
        `radial-gradient(ellipse ${radiusX}px ${radiusY}px at ${centerX}px ${centerY}px, transparent 0 82%, black 100%)`,
      );
    };

    const frame = window.requestAnimationFrame(updateSpotlight);
    window.addEventListener("resize", updateSpotlight);
    document.addEventListener("scroll", updateSpotlight, true);
    const messagesContainer = document.querySelector("[data-chat-messages='true']");
    const observer = new MutationObserver(updateSpotlight);
    if (messagesContainer) {
      observer.observe(messagesContainer, {
        attributes: true,
        attributeFilter: ["data-chat-user-prompt"],
        childList: true,
        subtree: true,
      });
    }

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateSpotlight);
      document.removeEventListener("scroll", updateSpotlight, true);
      observer.disconnect();
    };
  }, [isAuthenticated, isCalling]);

  async function toggleCall() {
    const client = clientRef.current;
    if (!client || isPreparing || isStarting || isStopping) return;

    setError("");
    if (isCalling) {
      setIsStopping(true);
      try {
        await client.stopStreaming();
        setIsCalling(false);
        setSpotlightMask("");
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
      setSpotlightMask("");
      try {
        await client.stopStreaming();
      } catch (stopError) {
        console.error("Could not clean up the failed Anam video call:", stopError);
      }
    } finally {
      setIsStarting(false);
    }
  }

  const buttonLabel = !isAuthenticated
    ? "Log in to use AI video call"
    : isPreparing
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
          disabled={!isAuthenticated || isPreparing || isStarting || isStopping || !isReady}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:h-11 sm:w-11 ${
            !isAuthenticated
              ? "bg-neutral-800 text-neutral-500"
              : isCalling
                ? "bg-blue-600 text-white hover:bg-blue-500"
                : "bg-white text-neutral-950 hover:bg-neutral-200"
          }`}
          aria-label={buttonLabel}
          aria-pressed={isAuthenticated && isCalling}
          title={error || buttonLabel}
        >
          {isPreparing || isStarting || isStopping ? (
            <LoaderCircle size={19} className="animate-spin" aria-hidden="true" />
          ) : isAuthenticated && isCalling ? (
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

      {isAuthenticated && isCalling && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px]"
          style={{
            maskImage: spotlightMask || undefined,
            maskRepeat: "no-repeat",
            WebkitMaskImage: spotlightMask || undefined,
            WebkitMaskRepeat: "no-repeat",
          }}
          aria-hidden="true"
        />
      )}
      <section
        className={`fixed bottom-24 right-3 z-[70] w-[min(90vw,24rem)] overflow-hidden rounded-2xl border border-white/10 bg-neutral-950 shadow-2xl ${
          isAuthenticated && isCalling ? "block" : "hidden"
        }`}
        aria-label="AI video call"
      >
        <video
          id={VIDEO_ELEMENT_ID}
          autoPlay
          playsInline
          className="aspect-[3/2] w-full bg-black object-cover"
        />
        <div className="relative flex min-h-24 items-center justify-center px-14 py-4">
          <p className="font-sans text-center text-3xl font-semibold leading-tight tracking-[-0.04em] text-neutral-200 sm:text-4xl">
            {isStarting ? "Connecting to Craden..." : "You’re talking with Craden"}
          </p>
          <button
            type="button"
            onClick={() => void toggleCall()}
            disabled={isStarting || isStopping}
            className="absolute right-4 rounded-full bg-blue-600 p-2 text-white transition hover:bg-blue-500 disabled:opacity-50"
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
