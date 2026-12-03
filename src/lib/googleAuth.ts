export interface GoogleUser {
  email: string;
  name?: string;
  picture?: string;
}

const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const STORAGE_GOOGLE_CLIENT_ID_KEY = 'dracos.googleClientId';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }) => GisTokenClient;
        revoke?: (token: string, done?: () => void) => void;
      };
    };
  };
}

let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;
let gisLoadPromise: Promise<void> | null = null;

export function getGoogleClientId(): string {
  try {
    const stored = localStorage.getItem(STORAGE_GOOGLE_CLIENT_ID_KEY);
    if (stored?.trim()) {
      return stored.trim();
    }
  } catch {
    // Ignore storage errors
  }
  const envId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
  return envId?.trim() ?? '';
}

export function setGoogleClientId(clientId: string): void {
  const normalized = clientId.trim();
  try {
    if (normalized) {
      localStorage.setItem(STORAGE_GOOGLE_CLIENT_ID_KEY, normalized);
    } else {
      localStorage.removeItem(STORAGE_GOOGLE_CLIENT_ID_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function loadGisScript(): Promise<void> {
  const win = window as GisWindow;
  if (win.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if ((window as GisWindow).google?.accounts?.oauth2) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Sign-In script.')),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error('Failed to load Google Sign-In script.'));
    document.head.appendChild(script);
  }).catch((err) => {
    gisLoadPromise = null;
    throw err;
  });

  return gisLoadPromise;
}

async function fetchDriveUserProfile(
  accessToken: string,
): Promise<GoogleUser | null> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      user?: {
        displayName?: string;
        emailAddress?: string;
        photoLink?: string;
      };
    };
    if (!data.user?.emailAddress) return null;
    return {
      email: data.user.emailAddress,
      name: data.user.displayName,
      picture: data.user.photoLink,
    };
  } catch {
    return null;
  }
}

export class MissingGoogleClientIdError extends Error {
  constructor() {
    super(
      'Configure your Google OAuth Web Client ID in Drive settings (or VITE_GOOGLE_CLIENT_ID) to sign in with Google.',
    );
    this.name = 'MissingGoogleClientIdError';
  }
}

export async function googleSignIn(clientIdOverride?: string): Promise<{
  user: GoogleUser | null;
  accessToken: string;
}> {
  const clientId = clientIdOverride?.trim() || getGoogleClientId();
  if (!clientId) {
    throw new MissingGoogleClientIdError();
  }

  await loadGisScript();
  const oauth2 = (window as GisWindow).google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services is unavailable in this browser.');
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_READONLY_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                'Google Drive access permission was not granted.',
            ),
          );
          return;
        }
        const expiresInMs = (response.expires_in ?? 3600) * 1000;
        cachedAccessToken = response.access_token;
        tokenExpiresAt = Date.now() + expiresInMs - 30_000;
        resolve(response.access_token);
      },
      error_callback: (err) => {
        reject(
          new Error(
            err.message ||
              (err.type === 'popup_closed'
                ? 'Google Sign-In popup was closed before completion.'
                : 'Google Sign-In failed.'),
          ),
        );
      },
    });

    tokenClient.requestAccessToken({
      prompt: cachedAccessToken ? '' : 'select_account',
    });
  });

  const user = await fetchDriveUserProfile(accessToken);
  return { user, accessToken };
}

export function getAccessToken(): string | null {
  if (!cachedAccessToken) return null;
  if (tokenExpiresAt > 0 && Date.now() >= tokenExpiresAt) {
    cachedAccessToken = null;
    tokenExpiresAt = 0;
    return null;
  }
  return cachedAccessToken;
}

export function clearCachedToken(): void {
  cachedAccessToken = null;
  tokenExpiresAt = 0;
}

export async function logout(): Promise<void> {
  const token = cachedAccessToken;
  clearCachedToken();
  if (token) {
    try {
      (window as GisWindow).google?.accounts?.oauth2?.revoke?.(token);
    } catch {
      // Ignore revoke failure
    }
  }
}
