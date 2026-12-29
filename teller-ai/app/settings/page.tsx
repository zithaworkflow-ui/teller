"use client";

import { useAppAuth } from "@/components/Auth0Provider";
import { Check, Download, LoaderCircle, Trash2, Upload } from "lucide-react";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import PayPalUpgradeButton from "@/components/PayPalUpgradeButton";
import { COUNTRY_OPTIONS, PHONE_CODE_OPTIONS, countryFlag, splitInternationalPhone } from "@/lib/country-options";
import { prepareVoicePrompt } from "@/lib/voice-prompt-client";
import { isVoicePromptManager, VOICE_PROMPT_MANAGER_EMAIL } from "@/lib/voice-prompt-access";
import { LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";
import { MAX_USER_MEMORIES, MAX_USER_MEMORY_CHARS } from "@/lib/user-memory";
import { MAX_PROFILE_PICTURE_BYTES, PROFILE_PICTURE_TYPES } from "@/lib/profile-picture";
import { DEFAULT_ANOMALY_REVIEWER_EMAILS } from "@/lib/anomaly-reviewer-access";

type UserMemory = {
  id: string;
  memory: string;
  createdAt: string;
};

type AnomalyEvent = {
  id: string;
  historyId: string;
  title: string;
  reporterEmail: string | null;
  findings: Array<{ code: string; detail: string }>;
  firstSeenAt: string;
  lastSeenAt: string;
};

export default function AccountSettingsPage() {
  const { user, isAuthenticated, isLoading, loginWithRedirect, logout, getAccessTokenSilently } = useAppAuth();
  const canManageVoiceSample = isVoicePromptManager(user?.email, user?.email_verified);
  const accountId = user?.sub || user?.email || "guest";
  const preferencesKey = `teller_preferences:${accountId}`;
  const [monthlyChatCount, setMonthlyChatCount] = useState(0);
  const [planName, setPlanName] = useState("Free");
  const [usageLimit, setUsageLimit] = useState(100);
  const [aiResponsesEnabled, setAiResponsesEnabled] = useState(true);
  const [saveMessage, setSaveMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [firstName, setFirstName] = useState(user?.given_name || user?.name?.split(" ")[0] || "");
  const [surname, setSurname] = useState(user?.family_name || user?.name?.split(" ").slice(1).join(" ") || "");
  const [country, setCountry] = useState("");
  const [phoneCountry, setPhoneCountry] = useState("US");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [profilePicture, setProfilePicture] = useState(user?.picture || "");
  const [hasCustomProfilePicture, setHasCustomProfilePicture] = useState(false);
  const [isUploadingProfilePicture, setIsUploadingProfilePicture] = useState(false);
  const [profilePictureMessage, setProfilePictureMessage] = useState("");
  const [profilePictureError, setProfilePictureError] = useState("");
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isUploadingVoiceSample, setIsUploadingVoiceSample] = useState(false);
  const [isPreparingVoiceSample, setIsPreparingVoiceSample] = useState(false);
  const [voiceSampleMessage, setVoiceSampleMessage] = useState("");
  const [voiceSampleError, setVoiceSampleError] = useState("");
  const [isExportingAccounts, setIsExportingAccounts] = useState(false);
  const [accountExportError, setAccountExportError] = useState("");
  const [accountTierEmail, setAccountTierEmail] = useState("");
  const [accountTierPlan, setAccountTierPlan] = useState("free");
  const [isUpdatingAccountTier, setIsUpdatingAccountTier] = useState(false);
  const [accountTierMessage, setAccountTierMessage] = useState("");
  const [accountTierError, setAccountTierError] = useState("");
  const [deleteAccountConfirmation, setDeleteAccountConfirmation] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState("");
  const [userMemories, setUserMemories] = useState<UserMemory[]>([]);
  const [memoryInput, setMemoryInput] = useState("");
  const [memoryError, setMemoryError] = useState("");
  const [memoryMessage, setMemoryMessage] = useState("");
  const [isLoadingMemories, setIsLoadingMemories] = useState(true);
  const [isSavingMemory, setIsSavingMemory] = useState(false);
  const [canReviewAnomalies, setCanReviewAnomalies] = useState(false);
  const [anomalyEvents, setAnomalyEvents] = useState<AnomalyEvent[]>([]);
  const [anomalyEventsError, setAnomalyEventsError] = useState("");
  const [resolvingAnomalyId, setResolvingAnomalyId] = useState<string | null>(null);
  const [anomalyReportTitle, setAnomalyReportTitle] = useState("");
  const [anomalyReportDescription, setAnomalyReportDescription] = useState("");
  const [isSubmittingAnomalyReport, setIsSubmittingAnomalyReport] = useState(false);
  const [anomalyReportMessage, setAnomalyReportMessage] = useState("");
  const [anomalyReportError, setAnomalyReportError] = useState("");

  const accountProfile = {
    name: [firstName, surname].filter(Boolean).join(" ") || user?.name || "Craden User",
    email: user?.email || "user@example.com",
    picture:
      profilePicture ||
      user?.picture ||
      "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=200&q=80",
  };
  const accountDeletionName = accountProfile.name;

  useEffect(() => {
    try {
      const storedPreferences = JSON.parse(localStorage.getItem(preferencesKey) || "null");
      if (storedPreferences) {
        setAiResponsesEnabled(storedPreferences.aiResponsesEnabled ?? true);
      }
    } catch {
      setAiResponsesEnabled(true);
    }
  }, [preferencesKey]);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    const loadAccount = async () => {
      try {
        const token = await getAccessTokenSilently();
        const response = await fetch(`/api/account?t=${Date.now()}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!response.ok) return;
        const account = await response.json();
        setProfilePicture(account.picture || user?.picture || "");
        setHasCustomProfilePicture(Boolean(account.hasCustomPicture));
        setFirstName(account.firstName || user?.given_name || account.name?.split(" ")[0] || "");
        setSurname(account.surname || user?.family_name || account.name?.split(" ").slice(1).join(" ") || "");
        setCountry(account.country || "");
        const parsedPhone = splitInternationalPhone(account.phone || "");
        const matchedPhoneCountry = PHONE_CODE_OPTIONS.find(
          (option) => option.code === account.phoneCountry && option.dialCode === parsedPhone.phoneCountryCode,
        );
        const selectedPhoneCountry = matchedPhoneCountry || PHONE_CODE_OPTIONS.find(
          (option) => option.dialCode === parsedPhone.phoneCountryCode,
        );
        setPhoneCountry(selectedPhoneCountry?.code || "US");
        setPhoneNumber(parsedPhone.phoneNumber);
        setPlanName(account.plan);
        setUsageLimit(account.usageLimit);
        if (Number.isInteger(account.usageCount)) setMonthlyChatCount(account.usageCount);
      } catch {
      }
    };

    void loadAccount();
    window.addEventListener("focus", loadAccount);
    window.addEventListener("pageshow", loadAccount);
    return () => {
      window.removeEventListener("focus", loadAccount);
      window.removeEventListener("pageshow", loadAccount);
    };
  }, [getAccessTokenSilently, isAuthenticated, isLoading, user]);

  async function uploadProfilePicture(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProfilePictureError("");
    setProfilePictureMessage("");

    if (!PROFILE_PICTURE_TYPES.includes(file.type as (typeof PROFILE_PICTURE_TYPES)[number])) {
      setProfilePictureError("Use a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > MAX_PROFILE_PICTURE_BYTES) {
      setProfilePictureError("Profile pictures must be 5 MB or smaller.");
      return;
    }

    setIsUploadingProfilePicture(true);
    try {
      const token = await getAccessTokenSilently();
      const formData = new FormData();
      formData.append("profilePicture", file);
      const response = await fetch("/api/account/profile-picture", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not upload your profile picture.");
      if (typeof result.picture !== "string" || !result.picture.startsWith("data:image/webp;base64,")) {
        throw new Error("The uploaded profile picture response was invalid.");
      }
      setProfilePicture(result.picture);
      setHasCustomProfilePicture(true);
      setProfilePictureMessage("Profile picture updated.");
    } catch (error) {
      setProfilePictureError(error instanceof Error ? error.message : "Could not upload your profile picture.");
    } finally {
      setIsUploadingProfilePicture(false);
    }
  }

  async function removeProfilePicture() {
    setIsUploadingProfilePicture(true);
    setProfilePictureError("");
    setProfilePictureMessage("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/account/profile-picture", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not remove your profile picture.");
      setProfilePicture(user?.picture || "");
      setHasCustomProfilePicture(false);
      setProfilePictureMessage("Using your account photo.");
    } catch (error) {
      setProfilePictureError(error instanceof Error ? error.message : "Could not remove your profile picture.");
    } finally {
      setIsUploadingProfilePicture(false);
    }
  }

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let active = true;
    const loadMemories = async () => {
      try {
        const token = await getAccessTokenSilently();
        const response = await fetch("/api/account/memory", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load saved memories.");
        if (!Array.isArray(result.memories)) throw new Error("The saved memories response was invalid.");
        if (active) setUserMemories(result.memories);
      } catch (error) {
        if (active) setMemoryError(error instanceof Error ? error.message : "Could not load saved memories.");
      } finally {
        if (active) setIsLoadingMemories(false);
      }
    };
    void loadMemories();
    return () => {
      active = false;
    };
  }, [getAccessTokenSilently, isAuthenticated, isLoading]);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;
    let active = true;
    const loadAnomalyEvents = async () => {
      try {
        const token = await getAccessTokenSilently();
        const response = await fetch("/api/admin/anomalies", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (response.status === 403) return;
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load anomaly reports.");
        if (!Array.isArray(result.events)) throw new Error("The anomaly reports response was invalid.");
        if (active) {
          setAnomalyEvents(result.events);
          setCanReviewAnomalies(true);
        }
      } catch (error) {
        if (active) {
          setAnomalyEventsError(
            error instanceof Error ? error.message : "Could not load anomaly reports.",
          );
        }
      }
    };
    void loadAnomalyEvents();
    const refreshTimer = window.setInterval(() => void loadAnomalyEvents(), 30_000);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, [getAccessTokenSilently, isAuthenticated, isLoading]);

  async function resolveAnomaly(id: string) {
    setResolvingAnomalyId(id);
    setAnomalyEventsError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/admin/anomalies", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not clear this anomaly report.");
      setAnomalyEvents((previous) => previous.filter((event) => event.id !== id));
    } catch (error) {
      setAnomalyEventsError(
        error instanceof Error ? error.message : "Could not clear this anomaly report.",
      );
    } finally {
      setResolvingAnomalyId(null);
    }
  }

  async function submitAnomalyReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmittingAnomalyReport(true);
    setAnomalyReportMessage("");
    setAnomalyReportError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/anomaly/report", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: anomalyReportTitle,
          description: anomalyReportDescription,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not submit the anomaly report.");
      setAnomalyReportTitle("");
      setAnomalyReportDescription("");
      setAnomalyReportMessage("Report submitted. The anomaly manager will review it.");
    } catch (error) {
      setAnomalyReportError(
        error instanceof Error ? error.message : "Could not submit the anomaly report.",
      );
    } finally {
      setIsSubmittingAnomalyReport(false);
    }
  }

  async function saveAllSettings() {
    setIsSavingSettings(true);
    setSaveMessage("");
    setSaveError("");
    try {
      if (isAuthenticated) {
        const token = await getAccessTokenSilently();
        const response = await fetch("/api/account", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ firstName, surname, country, phoneCountry, phoneNumber }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail || result.error || "Could not update profile.");
        setFirstName(result.firstName);
        setSurname(result.surname);
        setCountry(result.country);
        setPhoneCountry(result.phoneCountry);
        setPhoneNumber(result.phoneNumber);
      }

      localStorage.setItem(
        preferencesKey,
        JSON.stringify({ aiResponsesEnabled }),
      );
      setSaveMessage("Settings saved. Closing...");
      window.setTimeout(() => {
        window.close();
        if (!window.closed) window.location.replace("/chat");
      }, 200);
    } catch (error) {
      console.error("Could not save settings:", error);
      setSaveError(error instanceof Error ? error.message : "Could not save settings. Please try again.");
    } finally {
      setIsSavingSettings(false);
    }
  }

  async function uploadVoiceSample(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setIsUploadingVoiceSample(true);
    setIsPreparingVoiceSample(true);
    setVoiceSampleMessage("");
    setVoiceSampleError("");
    try {
      const voicePrompt = await prepareVoicePrompt(file);
      setIsPreparingVoiceSample(false);
      const token = await getAccessTokenSilently();
      const formData = new FormData();
      formData.append("voiceSample", voicePrompt, "voice-prompt.wav");
      const response = await fetch("/api/speech/voice-prompt", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not upload the voice sample.");
      setVoiceSampleMessage("First 10 seconds prepared and saved to PostgreSQL.");
    } catch (error) {
      setVoiceSampleError(error instanceof Error ? error.message : "Could not upload the voice sample.");
    } finally {
      setIsUploadingVoiceSample(false);
      setIsPreparingVoiceSample(false);
    }
  }

  async function exportAccounts() {
    setIsExportingAccounts(true);
    setAccountExportError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/admin/accounts", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not export the account list.");

      const blob = new Blob([JSON.stringify(result, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `craden-accounts-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      setAccountExportError(error instanceof Error ? error.message : "Could not export the account list.");
    } finally {
      setIsExportingAccounts(false);
    }
  }

  async function updateAccountTier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsUpdatingAccountTier(true);
    setAccountTierMessage("");
    setAccountTierError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/admin/accounts", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: accountTierEmail, planKey: accountTierPlan }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update the account tier.");
      setAccountTierMessage(`${result.email} is now on the ${result.plan} tier.`);
      setAccountTierEmail("");
    } catch (error) {
      setAccountTierError(error instanceof Error ? error.message : "Could not update the account tier.");
    } finally {
      setIsUpdatingAccountTier(false);
    }
  }

  async function deleteAccount() {
    setIsDeletingAccount(true);
    setDeleteAccountError("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmationName: deleteAccountConfirmation }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete Craden data.");
      localStorage.removeItem(preferencesKey);
      await logout({ logoutParams: { returnTo: window.location.origin } });
    } catch (error) {
      setDeleteAccountError(error instanceof Error ? error.message : "Could not delete the account.");
    } finally {
      setIsDeletingAccount(false);
    }
  }

  async function saveMemory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const memory = memoryInput.trim();
    if (!memory) return;

    setIsSavingMemory(true);
    setMemoryError("");
    setMemoryMessage("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/account/memory", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ memory }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save that memory.");
      if (!Array.isArray(result.memories)) throw new Error("The saved memories response was invalid.");
      setUserMemories(result.memories);
      setMemoryInput("");
      setMemoryMessage("Memory saved for future chats.");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : "Could not save that memory.");
    } finally {
      setIsSavingMemory(false);
    }
  }

  async function removeMemory(id: string) {
    setMemoryError("");
    setMemoryMessage("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/account/memory", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete that memory.");
      setUserMemories((current) => current.filter((item) => item.id !== id));
      setMemoryMessage("Memory deleted.");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : "Could not delete that memory.");
    }
  }

  async function clearMemories() {
    if (!window.confirm("Delete all saved memories? This cannot be undone.")) return;
    setMemoryError("");
    setMemoryMessage("");
    try {
      const token = await getAccessTokenSilently();
      const response = await fetch("/api/account/memory", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ clearAll: true }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete saved memories.");
      setUserMemories([]);
      setMemoryMessage("All memories deleted.");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : "Could not delete saved memories.");
    }
  }


  if (isLoading) {
    return <main className="min-h-dvh bg-neutral-950 px-6 py-10 text-white">Loading account...</main>;
  }

  return (
    <main className="min-h-dvh bg-neutral-950 px-6 py-10 text-white">
      <div className="mx-auto max-w-3xl rounded-2xl border border-neutral-800 bg-neutral-900 p-8 shadow-xl">
        <div className="mb-6 flex items-center gap-4">
          <img
            src={accountProfile.picture}
            alt={accountProfile.name}
            className="h-14 w-14 rounded-full object-cover"
          />
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-neutral-400">
              Profile
            </p>
            <h1 className="text-3xl font-bold">Account Settings</h1>
          </div>
        </div>
        {isAuthenticated && (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-700 px-3 py-2 text-sm hover:bg-neutral-800">
              {isUploadingProfilePicture ? <LoaderCircle size={16} className="animate-spin" /> : <Upload size={16} />}
              {isUploadingProfilePicture ? "Updating..." : "Change profile picture"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => void uploadProfilePicture(event)}
                disabled={isUploadingProfilePicture}
                className="sr-only"
              />
            </label>
            {hasCustomProfilePicture && (
              <button
                type="button"
                onClick={() => void removeProfilePicture()}
                disabled={isUploadingProfilePicture}
                className="rounded-lg border border-neutral-700 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-60"
              >
                Use account photo
              </button>
            )}
            {profilePictureMessage && <span className="text-sm text-emerald-400" role="status">{profilePictureMessage}</span>}
            {profilePictureError && <span className="text-sm text-red-400" role="alert">{profilePictureError}</span>}
          </div>
        )}

        <div className="mt-8 space-y-6">
          {isAuthenticated && canManageVoiceSample && (
            <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
              <h2 className="text-lg font-semibold">Registered account list</h2>
              <p className="mt-2 text-sm text-neutral-400">
                Download a JSON file with account details stored in PostgreSQL. Users are recorded when they open Account Settings.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void exportAccounts()}
                  disabled={isExportingAccounts}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black disabled:cursor-wait disabled:opacity-60"
                >
                  {isExportingAccounts
                    ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                    : <Download aria-hidden="true" className="h-4 w-4" />}
                  {isExportingAccounts ? "Preparing export..." : "Download account list"}
                </button>
                {accountExportError && <span role="alert" className="text-sm text-red-400">{accountExportError}</span>}
              </div>
              <form onSubmit={(event) => void updateAccountTier(event)} className="mt-6 border-t border-neutral-800 pt-5">
                <h3 className="text-sm font-semibold">Change a user&apos;s tier</h3>
                <p className="mt-1 text-sm text-neutral-400">
                  Enter another verified account email recorded in PostgreSQL and assign Free, Pro, or Business. This changes app access only, not billing subscriptions.
                </p>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <label className="min-w-56 flex-1 text-sm">
                    <span className="mb-1.5 block">Account email</span>
                    <input
                      type="email"
                      required
                      value={accountTierEmail}
                      onChange={(event) => setAccountTierEmail(event.target.value)}
                      className="h-10 w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white"
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1.5 block">Tier</span>
                    <select
                      value={accountTierPlan}
                      onChange={(event) => setAccountTierPlan(event.target.value)}
                      className="h-10 rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white"
                    >
                      <option value="free">Free</option>
                      <option value="pro-monthly">Pro</option>
                      <option value="business-monthly">Business</option>
                    </select>
                  </label>
                  <button
                    type="submit"
                    disabled={isUpdatingAccountTier}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-black disabled:cursor-wait disabled:opacity-60"
                  >
                    {isUpdatingAccountTier && <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />}
                    {isUpdatingAccountTier ? "Updating..." : "Update tier"}
                  </button>
                </div>
                {accountTierMessage && <p className="mt-3 text-sm text-emerald-400" role="status">{accountTierMessage}</p>}
                {accountTierError && <p className="mt-3 text-sm text-red-400" role="alert">{accountTierError}</p>}
              </form>
            </section>
          )}

          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="text-lg font-semibold">Personal details</h2>
            <div className="mt-4 space-y-4 text-sm text-neutral-300">
              <div className="grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block">Name</span>
                  <input
                    autoComplete="given-name"
                    value={firstName}
                    onChange={(event) => setFirstName(event.target.value)}
                    disabled={!isAuthenticated || isSavingSettings}
                    className="h-9 w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white disabled:opacity-60"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block">Surname</span>
                  <input
                    autoComplete="family-name"
                    value={surname}
                    onChange={(event) => setSurname(event.target.value)}
                    disabled={!isAuthenticated || isSavingSettings}
                    className="h-9 w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white disabled:opacity-60"
                  />
                </label>
              </div>
              <div className="border-b border-neutral-800 pb-3">
                <span>Email</span>
                <span className="float-right text-neutral-100">{accountProfile.email}</span>
              </div>
              <label className="block max-w-xl">
                <span className="mb-1.5 block">Country</span>
                <select
                  value={country}
                  onChange={(event) => {
                    setCountry(event.target.value);
                    const selectedCountry = COUNTRY_OPTIONS.find((option) => option.code === event.target.value);
                    if (selectedCountry) setPhoneCountry(selectedCountry.code);
                  }}
                  disabled={!isAuthenticated || isSavingSettings}
                  className="h-9 w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white disabled:opacity-60"
                >
                  <option value="">Select a country</option>
                  {COUNTRY_OPTIONS.map((option) => (
                    <option key={option.code} value={option.code}>{option.name}</option>
                  ))}
                </select>
              </label>
              <div className="max-w-xl">
                <label className="mb-1.5 block" htmlFor="phone-number">Phone</label>
                <div className="flex max-w-md gap-2">
                  <select
                    aria-label="Phone country calling code"
                    value={phoneCountry}
                    onChange={(event) => setPhoneCountry(event.target.value)}
                    disabled={!isAuthenticated || isSavingSettings}
                    className="h-9 w-36 shrink-0 rounded-md border border-neutral-700 bg-neutral-900 px-2 text-white outline-none focus:border-white disabled:opacity-60"
                  >
                    {PHONE_CODE_OPTIONS.map((option) => (
                      <option key={option.code} value={option.code}>
                        {countryFlag(option.code)} {option.dialCode} {option.name}
                      </option>
                    ))}
                  </select>
                  <input
                    id="phone-number"
                    type="tel"
                    autoComplete="tel-national"
                    value={phoneNumber}
                    onChange={(event) => setPhoneNumber(event.target.value)}
                    disabled={!isAuthenticated || isSavingSettings}
                    placeholder="Phone number"
                    className="h-9 min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 text-white outline-none focus:border-white disabled:opacity-60"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>Plan</span>
                <span className="text-neutral-100">{planName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Chats this month</span>
                <span className="text-neutral-100">{monthlyChatCount}/{usageLimit}</span>
              </div>
            </div>
          </section>

          {isAuthenticated && (
            <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Saved AI memory</h2>
                  <p className="mt-2 max-w-2xl text-sm text-neutral-400">
                    Only details you add here or explicitly ask Craden to remember are saved. They can personalize future Craden chats. Review or delete them at any time.
                  </p>
                </div>
                {userMemories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void clearMemories()}
                    className="rounded-md border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <form onSubmit={(event) => void saveMemory(event)} className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input
                  value={memoryInput}
                  onChange={(event) => setMemoryInput(event.target.value)}
                  maxLength={MAX_USER_MEMORY_CHARS}
                  placeholder="For example: I prefer concise answers."
                  aria-label="Memory to save"
                  className="h-10 min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-3 text-sm text-white outline-none focus:border-white"
                />
                <button
                  type="submit"
                  disabled={isSavingMemory || !memoryInput.trim() || userMemories.length >= MAX_USER_MEMORIES}
                  className="rounded-md bg-white px-4 py-2 text-sm font-medium text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSavingMemory ? "Saving..." : "Save memory"}
                </button>
              </form>
              <p className="mt-1 text-xs text-neutral-500">
                {memoryInput.length}/{MAX_USER_MEMORY_CHARS} characters · up to {MAX_USER_MEMORIES} memories
              </p>
              {isLoadingMemories ? (
                <p className="mt-3 text-sm text-neutral-400" role="status">Loading saved memories...</p>
              ) : userMemories.length > 0 ? (
                <ul className="mt-4 divide-y divide-neutral-800">
                  {userMemories.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <p className="break-words text-sm text-neutral-200">{item.memory}</p>
                        <time dateTime={item.createdAt} className="mt-1 block text-xs text-neutral-500">
                          Saved {new Date(item.createdAt).toLocaleDateString()}
                        </time>
                      </div>
                      <button
                        type="button"
                        onClick={() => void removeMemory(item.id)}
                        className="shrink-0 rounded px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-800 hover:text-white"
                        aria-label={`Delete memory: ${item.memory}`}
                      >
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
              ) : !isLoadingMemories ? (
                <p className="mt-4 text-sm text-neutral-500">No saved memories yet.</p>
              ) : null}
              {memoryMessage && <p className="mt-3 text-sm text-emerald-400" role="status">{memoryMessage}</p>}
              {memoryError && <p className="mt-3 text-sm text-rose-300" role="alert">{memoryError}</p>}
            </section>
          )}

          {isAuthenticated && (
            <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
              <h2 className="text-lg font-semibold">Shared AI voice sample</h2>
              <p className="mt-2 text-sm text-neutral-400">
                {canManageVoiceSample
                  ? "This sample is used for NVIDIA speech generation across all accounts. Upload a browser-supported audio recording of at least 3 seconds. The first 10 seconds are automatically cut and converted to mono, 16-bit PCM WAV at 22.05 kHz. Uploading replaces the shared sample."
                  : `This sample is used for NVIDIA speech generation across all accounts and is managed by ${VOICE_PROMPT_MANAGER_EMAIL}.`}
              </p>
              {canManageVoiceSample && <div className="mt-4 flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
                  {isUploadingVoiceSample
                    ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                    : <Upload aria-hidden="true" className="h-4 w-4" />}
                  {isPreparingVoiceSample
                    ? "Preparing..."
                    : isUploadingVoiceSample
                      ? "Uploading..."
                      : "Upload voice sample"}
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(event) => void uploadVoiceSample(event)}
                    disabled={isUploadingVoiceSample}
                    className="sr-only"
                  />
                </label>
                {voiceSampleMessage && <span role="status" className="text-sm text-emerald-400">{voiceSampleMessage}</span>}
                {voiceSampleError && <span role="alert" className="text-sm text-red-400">{voiceSampleError}</span>}
              </div>}
            </section>
          )}

          <section className="rounded-xl border border-amber-400/20 bg-neutral-950 p-5">
            <h2 className="text-lg font-semibold">Report an issue or anomaly</h2>
            <p className="mt-2 text-sm text-neutral-400">
              Describe an unexpected result or problem. Your title, details, and account identity are shared with the anomaly managers; chat history is not included.{" "}
              {DEFAULT_ANOMALY_REVIEWER_EMAILS.map((email, index) => (
                <span key={email}>
                  {index === 0 ? "" : index === DEFAULT_ANOMALY_REVIEWER_EMAILS.length - 1 ? " and " : ", "}
                  <a
                    href={`mailto:${email}`}
                    className="text-amber-200 underline underline-offset-2"
                  >
                    {email}
                  </a>
                </span>
              ))}
              .
            </p>
            {isAuthenticated ? (
              <form onSubmit={(event) => void submitAnomalyReport(event)} className="mt-4 space-y-3">
                <input
                  value={anomalyReportTitle}
                  onChange={(event) => setAnomalyReportTitle(event.target.value)}
                  maxLength={120}
                  required
                  placeholder="Short summary"
                  aria-label="Issue summary"
                  className="h-10 w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 text-sm text-white outline-none focus:border-white"
                />
                <textarea
                  value={anomalyReportDescription}
                  onChange={(event) => setAnomalyReportDescription(event.target.value)}
                  maxLength={2000}
                  required
                  rows={4}
                  placeholder="What happened, and what did you expect instead?"
                  aria-label="Issue details"
                  className="w-full resize-y rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none focus:border-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-neutral-500">
                    {anomalyReportDescription.length}/2000 characters
                  </p>
                  <button
                    type="submit"
                    disabled={isSubmittingAnomalyReport || !anomalyReportTitle.trim() || !anomalyReportDescription.trim()}
                    className="rounded-md bg-white px-4 py-2 text-sm font-medium text-neutral-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmittingAnomalyReport ? "Submitting..." : "Submit report"}
                  </button>
                </div>
                {anomalyReportMessage && (
                  <p className="text-sm text-emerald-400" role="status">{anomalyReportMessage}</p>
                )}
                {anomalyReportError && (
                  <p className="text-sm text-rose-300" role="alert">{anomalyReportError}</p>
                )}
              </form>
            ) : (
              <button
                type="button"
                onClick={() => void loginWithRedirect()}
                className="mt-4 rounded-md bg-white px-4 py-2 text-sm font-medium text-neutral-950"
              >
                Sign in to submit a report
              </button>
            )}
          </section>

          {isAuthenticated && canReviewAnomalies && (
            <section className="rounded-xl border border-amber-400/20 bg-neutral-950 p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">Chat anomaly and error reports</h2>
                  <p className="mt-1 text-sm text-neutral-400">
                    Reports from signed-in chats. Message contents are not stored in this inbox.
                  </p>
                </div>
                <span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-xs text-amber-200">
                  {anomalyEvents.length} open
                </span>
              </div>
              {anomalyEventsError && (
                <p className="mt-4 text-sm text-rose-300" role="alert">{anomalyEventsError}</p>
              )}
              {anomalyEvents.length > 0 ? (
                <ul className="mt-4 divide-y divide-neutral-800">
                  {anomalyEvents.map((event) => (
                    <li key={event.id} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="break-words text-sm font-medium text-neutral-100">
                            {event.title || "Untitled chat"}
                          </h3>
                          {event.findings.some((finding) => finding.code === "user_report") && (
                            <span className="mt-1 inline-block rounded bg-sky-400/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-200">
                              User-submitted report
                            </span>
                          )}
                          <p className="mt-1 text-xs text-neutral-500">
                            {event.reporterEmail || "Signed-in user"} ·{" "}
                            {event.findings.some((finding) => finding.code === "user_report")
                              ? "User report"
                              : `Chat ${event.historyId}`} · Last seen{" "}
                            {new Date(event.lastSeenAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <a
                            href={`/chat?agent=code&anomalyId=${encodeURIComponent(event.id)}`}
                            className="rounded-lg border border-sky-400/30 px-3 py-1.5 text-xs text-sky-200 hover:bg-sky-400/10"
                          >
                            Fix with Code Fixer
                          </a>
                          <button
                            type="button"
                            onClick={() => void resolveAnomaly(event.id)}
                            disabled={resolvingAnomalyId === event.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 hover:bg-neutral-800 disabled:cursor-wait disabled:opacity-60"
                          >
                            {resolvingAnomalyId === event.id
                              ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" />
                              : <Check size={13} aria-hidden="true" />}
                            Clear
                          </button>
                        </div>
                      </div>
                      <ul className="mt-3 space-y-1.5">
                        {event.findings.map((finding, index) => (
                          <li
                            key={`${finding.code}-${index}`}
                            className="rounded-md bg-neutral-900 px-3 py-2 text-xs text-amber-100"
                          >
                            <span className="mr-2 font-semibold">{finding.code.replaceAll("_", " ")}</span>
                            <span className="text-neutral-300">{finding.detail}</span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-sm text-neutral-500">No open anomaly or error reports.</p>
              )}
            </section>
          )}

          {isAuthenticated && planName === "Free" && (
            <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
              <h2 className="text-lg font-semibold">Upgrade your plan</h2>
              <p className="mt-2 text-sm text-neutral-400">Unlock more messages and faster responses.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <PayPalUpgradeButton
                  plan="pro-monthly"
                  className="rounded-lg bg-white px-4 py-3 text-sm font-semibold text-black"
                >
                  Upgrade to Pro
                </PayPalUpgradeButton>
                <PayPalUpgradeButton
                  plan="business-monthly"
                  className="rounded-lg border border-neutral-700 bg-neutral-900 px-4 py-3 text-sm font-semibold text-white"
                >
                  Upgrade to Business
                </PayPalUpgradeButton>
              </div>
            </section>
          )}

          <section className="rounded-xl border border-neutral-800 bg-neutral-950 p-5">
            <h2 className="text-lg font-semibold">Preferences</h2>
            <div className="mt-4 space-y-3 text-sm text-neutral-300">
              <label className="flex items-center justify-between gap-4">
                <span>AI responses in chat</span>
                <input
                  type="checkbox"
                  checked={aiResponsesEnabled}
                  onChange={(event) => setAiResponsesEnabled(event.target.checked)}
                  className="h-4 w-4 accent-white"
                />
              </label>
            </div>
          </section>

          {isAuthenticated && user?.sub !== LOCAL_TEST_USER_ID && (
            <section className="rounded-xl border border-red-900/60 bg-red-950/20 p-5">
              <h2 className="text-lg font-semibold text-red-200">Delete Craden data</h2>
              <p className="mt-2 text-sm text-neutral-300">
                This permanently deletes your Craden profile, chats, uploaded and generated media, memories, usage data, personal voice sample, and saved Google connection. Your sign-in account remains active and can be used to sign up again. This cannot be undone.
              </p>
              <p className="mt-2 text-sm text-amber-200">
                Deleting your account does not cancel a paid subscription. Cancel billing separately before proceeding.
              </p>
              <form
                className="mt-4 space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void deleteAccount();
                }}
              >
                <label htmlFor="delete-account-name" className="block text-sm text-neutral-300">
                  Type <span className="font-semibold text-white">{accountDeletionName}</span> to confirm.
                </label>
                <input
                  id="delete-account-name"
                  autoComplete="off"
                  spellCheck={false}
                  value={deleteAccountConfirmation}
                  onChange={(event) => setDeleteAccountConfirmation(event.target.value)}
                  disabled={isDeletingAccount}
                  className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white outline-none focus:border-red-400"
                />
                <button
                  type="submit"
                  disabled={isDeletingAccount || deleteAccountConfirmation.trim() !== accountDeletionName}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDeletingAccount
                    ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                    : <Trash2 aria-hidden="true" className="h-4 w-4" />}
                  {isDeletingAccount ? "Deleting data..." : "Permanently delete Craden data"}
                </button>
                {deleteAccountError && <p role="alert" className="text-sm text-red-300">{deleteAccountError}</p>}
              </form>
            </section>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            {saveMessage && <span className="text-sm text-emerald-400">{saveMessage}</span>}
            {saveError && <span className="text-sm text-rose-400" role="alert">{saveError}</span>}
            <button
              type="button"
              onClick={() => void saveAllSettings()}
              disabled={isSavingSettings}
              className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSavingSettings ? "Saving..." : "Save all"}
            </button>
            {isAuthenticated ? (
              <button
                type="button"
                onClick={() => logout({ logoutParams: { returnTo: typeof window !== "undefined" ? window.location.origin : undefined } })}
                className="rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-2 text-sm font-medium text-white"
              >
                Log out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => loginWithRedirect()}
                className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black"
              >
                Log in
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
