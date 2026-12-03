import type { DesignPlacement, ShirtPlacementPreset } from './modelPrintArea';
import type { BaseColorMode } from './textureMapper';

const STORAGE_KEY = 'dracos.savedPlacements.v1';
const MAX_SAVED_ENTRIES = 120;

export interface SavedDesignConfig {
  baseMode?: BaseColorMode;
  customBaseHex?: string;
  mugAccentHex?: string | null;
  shirtPreset?: ShirtPlacementPreset;
  frontPlacement?: DesignPlacement;
  backPlacement?: DesignPlacement;
  backSameAsFront?: boolean;
  updatedAt: number;
}

function readStore(): Record<string, SavedDesignConfig> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedDesignConfig>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, SavedDesignConfig>): void {
  try {
    const entries = Object.entries(store);
    if (entries.length > MAX_SAVED_ENTRIES) {
      entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
      const trimmed = Object.fromEntries(entries.slice(0, MAX_SAVED_ENTRIES));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota or storage errors
  }
}

export function loadSavedDesignConfig(
  designKey: string,
): SavedDesignConfig | null {
  if (!designKey) return null;
  const store = readStore();
  return store[designKey] ?? null;
}

export function saveDesignConfig(
  designKey: string,
  patch: Partial<Omit<SavedDesignConfig, 'updatedAt'>>,
): void {
  if (!designKey) return;
  const store = readStore();
  const prev = store[designKey] ?? { updatedAt: Date.now() };
  store[designKey] = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  writeStore(store);
}

export function clearSavedDesignConfig(designKey: string): void {
  if (!designKey) return;
  const store = readStore();
  if (!(designKey in store)) return;
  delete store[designKey];
  writeStore(store);
}
