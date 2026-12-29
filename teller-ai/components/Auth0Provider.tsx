"use client";

import { Auth0Provider as Auth0SdkProvider, useAuth0 } from "@auth0/auth0-react";
import type {
  AppState,
  GetTokenSilentlyOptions,
  LogoutOptions,
  RedirectLoginOptions,
  User,
} from "@auth0/auth0-react";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import GoogleLoginDialog from "@/components/GoogleLoginDialog";
import ProfileSetupDialog from "@/components/ProfileSetupDialog";
import { LOCAL_TEST_ACCESS_TOKEN, LOCAL_TEST_USER_ID } from "@/lib/local-test-auth";

const localSessionKey = "teller-local-test-session";
type Auth0RuntimeConfig = {
  domain: string | null;
  clientId: string | null;
  callbackUrl: string | null;
  audience: string | null;
};
const localTestUser: User = {
  sub: LOCAL_TEST_USER_ID,
  name: "Local Test Account",
  email: "local-test@example.test",
};
const localAuthListeners = new Set<() => void>();

function subscribeToLocalAuth(listener: () => void) {
  localAuthListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    localAuthListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getLocalAuthSnapshot() {
  return localStorage.getItem(localSessionKey) !== "signed-out";
}

function notifyLocalAuthChange(isAuthenticated: boolean) {
  localStorage.setItem(localSessionKey, isAuthenticated ? "signed-in" : "signed-out");
  localAuthListeners.forEach((listener) => listener());
}

type AppAuth = {
  user?: User;
  isAuthenticated: boolean;
  isLoading: boolean;
  loginWithRedirect: (options?: RedirectLoginOptions) => Promise<void>;
  logout: (options?: LogoutOptions) => Promise<void>;
  getAccessTokenSilently: (options?: GetTokenSilentlyOptions) => Promise<string>;
};

const AppAuthContext = createContext<AppAuth | null>(null);

export function useAppAuth() {
  const auth = useContext(AppAuthContext);
  if (!auth) throw new Error("useAppAuth must be used within AppAuthProvider.");
  return auth;
}

function Auth0AppAuthBridge({ children }: { children: ReactNode }) {
  const auth = useAuth0();
  const router = useRouter();
  const [loginOptions, setLoginOptions] = useState<RedirectLoginOptions | null>(null);

  const loginWithRedirect = useCallback(async (options?: RedirectLoginOptions) => {
    setLoginOptions(options || {});
  }, []);

  const continueWithGoogle = useCallback(async () => {
    await auth.loginWithPopup({
      authorizationParams: {
        connection: "google-oauth2",
        prompt: "select_account",
      },
    });
    const returnTo = loginOptions?.appState?.returnTo;
    setLoginOptions(null);
    if (returnTo) {
      const returnUrl = new URL(returnTo, window.location.origin);
      if (returnUrl.origin === window.location.origin) {
        router.push(`${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`);
      }
    }
  }, [auth, loginOptions, router]);

  const value = useMemo<AppAuth>(
    () => ({ ...auth, loginWithRedirect }),
    [auth, loginWithRedirect],
  );

  return (
    <AppAuthContext.Provider value={value}>
      {children}
      <ProfileSetupDialog
        user={auth.user}
        isAuthenticated={auth.isAuthenticated}
        isLoading={auth.isLoading}
        getAccessTokenSilently={auth.getAccessTokenSilently}
      />
      <GoogleLoginDialog
        isOpen={loginOptions !== null}
        onClose={() => setLoginOptions(null)}
        onContinue={continueWithGoogle}
      />
    </AppAuthContext.Provider>
  );
}

function LocalTestAuthProvider({ children }: { children: ReactNode }) {
  const [loginOptions, setLoginOptions] = useState<RedirectLoginOptions | null>(null);
  const isAuthenticated = useSyncExternalStore(
    subscribeToLocalAuth,
    getLocalAuthSnapshot,
    () => true,
  );

  const loginWithRedirect = useCallback(async (options?: RedirectLoginOptions) => {
    setLoginOptions(options || {});
  }, []);

  const continueWithGoogle = useCallback(async () => {
    notifyLocalAuthChange(true);
    const returnTo = loginOptions?.appState?.returnTo;
    setLoginOptions(null);
    if (returnTo) window.location.assign(returnTo);
  }, [loginOptions]);

  const logout = useCallback(async (options?: LogoutOptions) => {
    notifyLocalAuthChange(false);
    window.location.assign(options?.logoutParams?.returnTo || "/");
  }, []);

  const getAccessTokenSilently = useCallback(async () => LOCAL_TEST_ACCESS_TOKEN, []);

  const value = useMemo<AppAuth>(
    () => ({
      user: isAuthenticated ? localTestUser : undefined,
      isAuthenticated,
      isLoading: false,
      loginWithRedirect,
      logout,
      getAccessTokenSilently,
    }),
    [getAccessTokenSilently, isAuthenticated, loginWithRedirect, logout],
  );

  return (
    <AppAuthContext.Provider value={value}>
      {children}
      <ProfileSetupDialog
        user={isAuthenticated ? localTestUser : undefined}
        isAuthenticated={isAuthenticated}
        isLoading={false}
        getAccessTokenSilently={getAccessTokenSilently}
      />
      <GoogleLoginDialog
        isOpen={loginOptions !== null}
        onClose={() => setLoginOptions(null)}
        onContinue={continueWithGoogle}
        buttonLabel="Continue with local test account"
        description="Use the local development test session."
        showGoogleMark={false}
      />
    </AppAuthContext.Provider>
  );
}

function RuntimeAuth0Provider({ children }: { children: ReactNode }) {
  const [configState, setConfigState] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; config: Auth0RuntimeConfig }
  >({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    async function loadConfig() {
      try {
        const response = await fetch("/api/auth/config", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Auth0 config request failed (${response.status}).`);
        const config = (await response.json()) as Auth0RuntimeConfig;
        setConfigState({ status: "ready", config });
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Failed to load Auth0 runtime configuration:", error);
          setConfigState({ status: "error" });
        }
      }
    }

    void loadConfig();
    return () => controller.abort();
  }, []);

  if (configState.status === "loading") {
    return (
      <main className="m-auto max-w-xl p-8 text-center" role="status">
        <p className="text-sm">Loading sign-in configuration...</p>
      </main>
    );
  }
  if (configState.status === "error") {
    return (
      <main className="m-auto max-w-xl p-8 text-center">
        <h1 className="text-xl font-semibold">Unable to load sign-in configuration</h1>
        <p className="mt-3 text-sm">Refresh the page or contact the site administrator.</p>
      </main>
    );
  }

  const { domain, clientId, callbackUrl, audience } = configState.config;
  if (!domain || !clientId) {
    return (
      <main className="m-auto max-w-xl p-8 text-center">
        <h1 className="text-xl font-semibold">Auth0 is not configured</h1>
        <p className="mt-3 text-sm">
          Set NEXT_PUBLIC_AUTH0_DOMAIN and NEXT_PUBLIC_AUTH0_CLIENT_ID to enable sign-in.
        </p>
      </main>
    );
  }

  const redirectUri =
    callbackUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/`
      : "http://localhost:3000/");

  function handleRedirectCallback(appState?: AppState) {
    if (typeof window !== "undefined") {
      window.history.replaceState({}, document.title, appState?.returnTo || "/settings");
    }
  }

  return (
    <Auth0SdkProvider
      domain={domain}
      clientId={clientId}
      authorizationParams={{
        redirect_uri: redirectUri,
        ...(audience ? { audience } : {}),
        scope: "openid profile email",
      }}
      onRedirectCallback={handleRedirectCallback}
      cacheLocation="localstorage"
    >
      <Auth0AppAuthBridge>{children}</Auth0AppAuthBridge>
    </Auth0SdkProvider>
  );
}

export function AppAuthProvider({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === "development") {
    return <LocalTestAuthProvider>{children}</LocalTestAuthProvider>;
  }
  return <RuntimeAuth0Provider>{children}</RuntimeAuth0Provider>;
}
