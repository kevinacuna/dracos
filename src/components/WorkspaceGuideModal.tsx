import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { useState } from 'react';

interface WorkspaceGuideModalProps {
  open: boolean;
  onClose: () => void;
}

const GIT_COMMANDS = `# 1. Download & extract this AI Studio project locally
# 2. Copy the updated Android files back to your repo root (or keep both folders)
git checkout -b update/web-and-android
git status
git add .
git commit -m "Add Dracos web previewer and sync Android workspace"
git push -u origin update/web-and-android`;

export function WorkspaceGuideModal({ open, onClose }: WorkspaceGuideModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(GIT_COMMANDS);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-guide-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2
            id="workspace-guide-title"
            className="text-lg font-semibold text-slate-900"
          >
            Android Workspace & GitHub Backup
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

        <div className="space-y-4 p-6 text-sm text-slate-600">
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900">
              Dual Structure in This Project
            </h3>
            <p className="leading-relaxed">
              The live web app runs from the root (<span className="font-mono text-slate-800">src/</span> &{' '}
              <span className="font-mono text-slate-800">public/</span>), while your original Android Kotlin + Jetpack Compose project from{' '}
              <span className="font-mono text-slate-800">kevinacuna/dracos</span> is stored in{' '}
              <span className="font-mono text-slate-800">android/</span> so both codebases can be updated side-by-side.
            </p>
            <p className="leading-relaxed">
              To compile the APK or run the Android emulator, open the{' '}
              <span className="font-mono text-slate-800">android/</span> folder in Android Studio (or import it into an Android AI Studio project).
            </p>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">
                Push Updates Back to GitHub
              </h3>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy git steps</span>
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100">
              {GIT_COMMANDS}
            </pre>
            <a
              href="https://github.com/kevinacuna/dracos"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
            >
              <span>Open kevinacuna/dracos on GitHub</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
