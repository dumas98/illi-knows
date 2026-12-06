import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FirebaseError } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User
} from 'firebase/auth';
import { CAMPUS_EMAIL_DOMAIN, type ConfigDTO, type DemoPersonaKey, type MeDTO } from '@illi-knows/shared';
import { ApiError, api, canUseAccount } from '../lib/api';
import { getDemoPersona, setDemoPersona } from '../lib/demo';
import { auth } from '../lib/firebase';
import { AuthContext, type AuthContextValue, type AuthStatus } from './context';

const WRONG_DOMAIN = `Use your @${CAMPUS_EMAIL_DOMAIN} account to sign in.`;

function friendlyError(err: unknown): string | null {
  if (err instanceof ApiError) return err.message;
  if (!(err instanceof FirebaseError)) return 'Something went wrong. Try again.';
  switch (err.code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return null;
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/email-already-in-use':
      return "That email and password don't match.";
    case 'auth/weak-password':
      return 'Use a password with at least 6 characters.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a minute and try again.';
    case 'auth/network-request-failed':
      return "Can't reach the sign-in service. Check your connection.";
    default:
      return 'Sign-in failed. Try again.';
  }
}

function needsProfile(user: User | null): boolean {
  return !!user && !user.emailVerified && !user.displayName?.trim() && user.providerData.some(p => p.providerId === 'password');
}

async function continueWithPassword(email: string, password: string): Promise<void> {
  if (!canUseAccount(email)) throw new ApiError(400, 'email_domain', WRONG_DOMAIN);
  try {
    await signInWithEmailAndPassword(auth, email, password);
    return;
  } catch (err) {
    // Firebase can return invalid-credential for either an unknown email or an incorrect password.
    if (!(err instanceof FirebaseError) || !['auth/user-not-found', 'auth/invalid-credential'].includes(err.code)) throw err;
  }
  await createUserWithEmailAndPassword(auth, email, password);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [dialog, setDialog] = useState({ open: false, title: 'Sign in to Illi-Knows' });
  const after = useRef<(() => void) | null>(null);
  const [persona, setPersona] = useState<DemoPersonaKey | null>(getDemoPersona);
  const config = useQuery({
    queryKey: ['config'],
    queryFn: ({ signal }) => api<ConfigDTO>('/api/config', { signal }),
    staleTime: Infinity,
    retry: 1
  });
  const demoMode = !!config.data?.demoMode;
  // A persona only counts while the API is in demo mode and nobody is signed in for real.
  const demoPersona = demoMode && !firebaseUser ? persona : null;

  const signOut = useCallback(async () => {
    after.current = null;
    setDemoPersona(null);
    setPersona(null);
    await firebaseSignOut(auth);
    queryClient.removeQueries({ queryKey: ['me'] });
    await queryClient.invalidateQueries();
  }, [queryClient]);

  useEffect(
    () =>
      onIdTokenChanged(auth, user => {
        if (!user) setVerificationPending(false);
        if (user && !canUseAccount(user.email)) {
          setError(WRONG_DOMAIN);
          void firebaseSignOut(auth);
        }
        setFirebaseUser(user);
        setVersion(v => v + 1);
        setReady(true);
      }),
    []
  );

  const usable = !verificationPending && !!firebaseUser && firebaseUser.emailVerified && canUseAccount(firebaseUser.email);
  const meKey = ['me', firebaseUser?.uid ?? (demoPersona ? `demo:${demoPersona}` : undefined)];
  const meQuery = useQuery({
    queryKey: meKey,
    queryFn: async () => {
      const firstLoad = !queryClient.getQueryData(meKey);
      let me: MeDTO;
      try {
        me = await api<MeDTO>('/api/me');
      } catch (err) {
        setError(friendlyError(err));
        await signOut();
        throw err;
      }
      if (firstLoad) {
        setDialog(d => (d.open ? { ...d, open: false } : d));
        const run = after.current;
        after.current = null;
        void queryClient.invalidateQueries({ predicate: q => q.queryKey[0] !== 'me' });
        if (run) queueMicrotask(run);
      }
      return me;
    },
    enabled: usable || !!demoPersona,
    retry: false,
    staleTime: 5 * 60_000
  });

  let status: AuthStatus = 'loading';
  if (!ready) status = 'loading';
  else if (demoPersona) status = meQuery.data ? 'signed-in' : meQuery.isError ? 'guest' : 'loading';
  else if (!firebaseUser || !canUseAccount(firebaseUser.email)) status = 'guest';
  else if (verificationPending || !firebaseUser.emailVerified) status = 'unverified';
  else if (meQuery.data) status = 'signed-in';
  else if (meQuery.isError) status = 'guest';

  const attempt = useCallback(async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      needsProfile: status === 'unverified' && needsProfile(firebaseUser),
      firebaseUser,
      me: meQuery.data ?? null,
      error,
      busy,
      dialog,
      signInWithGoogle: () =>
        attempt(async () => {
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ hd: CAMPUS_EMAIL_DOMAIN, prompt: 'select_account' });
          await signInWithPopup(auth, provider);
        }),
      continueWithEmail: (email, password) => attempt(() => continueWithPassword(email.trim(), password)),
      completeRegistration: name =>
        attempt(async () => {
          const user = auth.currentUser;
          const displayName = name.trim();
          if (!user || !needsProfile(user)) return;
          if (!displayName || displayName.length > 80) {
            throw new ApiError(400, 'invalid_name', 'Enter your full name, up to 80 characters.');
          }
          await updateProfile(user, { displayName });
          await sendEmailVerification(user);
        }),
      resendVerification: () =>
        attempt(async () => {
          if (auth.currentUser) await sendEmailVerification(auth.currentUser);
        }),
      checkVerification: () =>
        attempt(async () => {
          const user = auth.currentUser;
          if (!user) return;
          // Reload can expose emailVerified before Firebase has refreshed the ID token.
          setVerificationPending(true);
          await user.reload();
          if (!user.emailVerified) throw new ApiError(400, 'email_unverified', "We can't see the verification yet. Click the link in the email, then try again.");
          await user.getIdToken(true);
          if (auth.currentUser?.uid === user.uid) {
            setFirebaseUser(user);
            setVersion(v => v + 1);
            setVerificationPending(false);
          }
        }),
      signOut,
      requireSignIn: (title, then) => {
        if (status === 'signed-in') {
          then?.();
          return;
        }
        after.current = then ?? null;
        setError(null);
        setDialog({ open: true, title });
      },
      openSignIn: title => {
        after.current = null;
        setError(null);
        setDialog({ open: true, title: title ?? 'Sign in to Illi-Knows' });
      },
      closeDialog: () => {
        after.current = null;
        setDialog(d => ({ ...d, open: false }));
      },
      demo: demoMode
        ? {
            personas: config.data?.demoPersonas ?? [],
            persona: demoPersona,
            viewAs: async key => {
              after.current = null;
              setDialog(d => ({ ...d, open: false }));
              if (auth.currentUser) await firebaseSignOut(auth);
              setDemoPersona(key);
              setPersona(key);
              queryClient.removeQueries({ queryKey: ['me'] });
              await queryClient.invalidateQueries();
            }
          }
        : undefined
    }),
    [status, firebaseUser, meQuery.data, error, busy, dialog, attempt, signOut, demoMode, demoPersona, config.data, queryClient]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
