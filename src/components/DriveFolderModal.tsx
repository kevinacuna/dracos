import { useEffect, useState } from 'react';
import { Folder, KeyRound, Search, X } from 'lucide-react';
import type { DriveFolderCandidate } from '../types/dracos';
import {
  listTopLevelDriveFolders,
  searchDriveFolders,
} from '../lib/driveSync';
import { getGoogleClientId, setGoogleClientId } from '../lib/googleAuth';
import { normalizeDriveFolderId } from '../lib/productUtils';

interface DriveFolderModalProps {
  open: boolean;
  initialFolderId: string;
  accessToken: string | null;
  onClose: () => void;
  onConfirmFolder: (folderId: string) => void;
}

export function DriveFolderModal({
  open,
  initialFolderId,
  accessToken,
  onClose,
  onConfirmFolder,
}: DriveFolderModalProps) {
  const [clientIdInput, setClientIdInput] = useState(() => getGoogleClientId());
  const [inputValue, setInputValue] = useState(initialFolderId);
  const [searchQuery, setSearchQuery] = useState('');
  const [folders, setFolders] = useState<DriveFolderCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setClientIdInput(getGoogleClientId());
    setInputValue(initialFolderId);
    setError(null);
    if (!accessToken) {
      setFolders([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    listTopLevelDriveFolders(accessToken)
      .then((list) => {
        if (!cancelled) setFolders(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to list Drive folders.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialFolderId, accessToken]);

  if (!open) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const results = await searchDriveFolders(accessToken, searchQuery);
      setFolders(results);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Folder search failed.',
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSaveClientId = () => {
    setGoogleClientId(clientIdInput);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setGoogleClientId(clientIdInput);
    const normalized = normalizeDriveFolderId(inputValue);
    if (!normalized) {
      setError('Paste a valid Google Drive folder URL or folder ID.');
      return;
    }
    onConfirmFolder(normalized);
  };

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-folder-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2
            id="drive-folder-modal-title"
            className="text-lg font-semibold text-slate-900"
          >
            Google Drive Connection & Root Folder
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 p-6">
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <label
              htmlFor="google-client-id-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-700"
            >
              <KeyRound className="h-3.5 w-3.5 text-slate-500" />
              <span>Google OAuth Web Client ID</span>
            </label>
            <div className="flex gap-2">
              <input
                id="google-client-id-input"
                type="text"
                value={clientIdInput}
                onChange={(e) => setClientIdInput(e.target.value)}
                placeholder="303539964074-....apps.googleusercontent.com"
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveClientId}
                className="whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Save ID
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Create an OAuth 2.0 Web Client ID in Google Cloud Console and add{' '}
              <span className="font-mono text-slate-700">{currentOrigin}</span>{' '}
              under Authorized JavaScript origins.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            <label
              htmlFor="drive-folder-input"
              className="block text-sm font-medium text-slate-700"
            >
              Drive folder URL or ID
            </label>
            <div className="flex gap-2">
              <input
                id="drive-folder-input"
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                className="whitespace-nowrap shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                Use Folder
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Subfolders like <span className="font-mono">Cups/</span>,{' '}
              <span className="font-mono">Tazas/</span>,{' '}
              <span className="font-mono">Shirts/</span>, or{' '}
              <span className="font-mono">Pencils/</span> map automatically to 3D models.
            </p>
          </form>

          {accessToken ? (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <form onSubmit={handleSearch} className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search your Drive folders..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Search
                </button>
              </form>

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </p>
              )}

              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {loading ? (
                  <div className="p-4 text-center text-sm text-slate-500">
                    Loading Drive folders...
                  </div>
                ) : folders.length === 0 ? (
                  <div className="p-4 text-center text-sm text-slate-500">
                    No folders found. Paste a folder URL or ID above.
                  </div>
                ) : (
                  folders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => onConfirmFolder(folder.id)}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-slate-50"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Folder className="h-4 w-4 shrink-0 text-blue-600" />
                        <span className="truncate text-sm font-medium text-slate-800">
                          {folder.name}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-400">
                        {folder.id.slice(0, 10)}...
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Sign in with Google first to browse your Google Drive folders, or paste your folder ID above to save it for sign-in.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
