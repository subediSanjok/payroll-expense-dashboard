import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setApiSecurityContext, type AuthSession } from "../api";

type AuthContextValue = {
  session: AuthSession | null;
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string, mfaCode?: string) => Promise<void>;
  bootstrap: (input: { displayName: string; email: string; password: string; setupToken: string; workspaceName: string }) => Promise<void>;
  acceptInvitation: (input: { token: string; password: string; displayName?: string }) => Promise<void>;
  resetPassword: (token: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  refreshSession: () => Promise<AuthSession | null>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function messageFrom(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    try {
      const current = await api.getAuthSession();
      setApiSecurityContext(current.selectedWorkspaceId, current.csrfToken);
      setSession(current);
      setError(null);
      return current;
    } catch (reason) {
      setApiSecurityContext(null, null);
      setSession(null);
      if (reason instanceof Error && !reason.message.includes("Authentication required")) {
        setError(messageFrom(reason));
      }
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshSession().finally(() => setLoading(false));
  }, [refreshSession]);

  const establishSession = useCallback(async (
    response: Pick<AuthSession, "selectedWorkspaceId" | "csrfToken">
  ) => {
    setApiSecurityContext(response.selectedWorkspaceId, response.csrfToken);
    const current = await api.getAuthSession();
    setSession(current);
    setError(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string, mfaCode?: string) => {
    setError(null);
    try {
      const response = await api.login(email, password, mfaCode);
      await establishSession(response);
    } catch (reason) {
      setError(messageFrom(reason));
      throw reason;
    }
  }, [establishSession]);

  const bootstrap = useCallback(async (input: {
    displayName: string; email: string; password: string; setupToken: string; workspaceName: string;
  }) => {
    setError(null);
    try {
      const response = await api.bootstrapOwner(input);
      await establishSession(response);
    } catch (reason) {
      setError(messageFrom(reason));
      throw reason;
    }
  }, [establishSession]);

  const acceptInvitation = useCallback(async (input: {
    token: string; password: string; displayName?: string;
  }) => {
    setError(null);
    try {
      const response = await api.acceptInvitation(input);
      await establishSession(response);
    } catch (reason) {
      setError(messageFrom(reason));
      throw reason;
    }
  }, [establishSession]);

  const resetPassword = useCallback(async (token: string, password: string) => {
    setError(null);
    try {
      await api.completePasswordReset(token, password);
      setApiSecurityContext(null, null);
      setSession(null);
    } catch (reason) {
      setError(messageFrom(reason));
      throw reason;
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
      setApiSecurityContext(null, null);
      setSession(null);
      setError(null);
    } catch (reason) {
      setError(messageFrom(reason));
      throw reason;
    }
  }, []);

  const switchWorkspace = useCallback(async (workspaceId: string) => {
    if (!session?.workspaces.some(workspace => workspace.id === workspaceId)) {
      throw new Error("You do not belong to that workspace");
    }
    const previousWorkspaceId = session.selectedWorkspaceId;
    setApiSecurityContext(workspaceId, session.csrfToken);
    try {
      const current = await api.getAuthSession();
      setSession(current);
      setError(null);
    } catch (reason) {
      setApiSecurityContext(previousWorkspaceId, session.csrfToken);
      setError(messageFrom(reason));
      throw reason;
    }
  }, [session]);

  const value = useMemo<AuthContextValue>(() => ({
    session,
    loading,
    error,
    signIn,
    bootstrap,
    acceptInvitation,
    resetPassword,
    signOut,
    switchWorkspace,
    refreshSession
  }), [session, loading, error, signIn, bootstrap, acceptInvitation, resetPassword, signOut, switchWorkspace, refreshSession]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
