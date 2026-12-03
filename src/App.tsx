import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  Folder,
  Image as ImageIcon,
  LogOut,
  RefreshCw,
  Search,
} from 'lucide-react';
import { DriveFolderModal } from './components/DriveFolderModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import {
  Product3DPreview,
  type PrintSpecSummary,
} from './components/Product3DPreview';
import { WorkspaceGuideModal } from './components/WorkspaceGuideModal';
import {
  downloadDriveFileAsObjectUrl,
  DriveAuthExpiredError,
  syncDriveCatalog,
} from './lib/driveSync';
import {
  clearCachedToken,
  getAccessToken,
  googleSignIn,
  logout,
  MissingGoogleClientIdError,
  type GoogleUser,
} from './lib/googleAuth';
import { buildSampleCatalog } from './lib/sampleCatalog';
import type {
  CatalogNode,
  ProductItem,
  ProductType,
  SyncStatus,
} from './types/dracos';

const STORAGE_DRIVE_FOLDER_KEY = 'dracos.driveRootFolderId';

type ModelOverride = 'auto' | 'cup' | 'shirt' | 'pencil';

export default function App() {
  const [user, setUser] = useState<GoogleUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const [driveFolderId, setDriveFolderId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_DRIVE_FOLDER_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [driveRootName, setDriveRootName] = useState<string>('Google Drive');

  const [nodes, setNodes] = useState<CatalogNode[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [catalogSource, setCatalogSource] = useState<'sample' | 'drive'>('sample');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [modelOverride, setModelOverride] = useState<ModelOverride>('auto');

  const [customTextureUrl, setCustomTextureUrl] = useState<string | null>(null);
  const [customTextureName, setCustomTextureName] = useState<string | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ kind: 'idle' });
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedSpecs, setCopiedSpecs] = useState(false);
  const [printSpecs, setPrintSpecs] = useState<PrintSpecSummary | null>(null);

  const blobCacheRef = useRef<Map<string, string>>(new Map());
  const studioSectionRef = useRef<HTMLElement | null>(null);
  const catalogSectionRef = useRef<HTMLElement | null>(null);

  // Load bundled sample catalog on initial mount
  useEffect(() => {
    let active = true;
    buildSampleCatalog().then((dataset) => {
      if (!active) return;
      setNodes(dataset.nodes);
      setProducts(dataset.products);
      setSelectedProductId(dataset.products[0]?.id ?? null);
    });
    return () => {
      active = false;
    };
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    const cache = blobCacheRef.current;
    return () => {
      cache.forEach((url) => URL.revokeObjectURL(url));
      cache.clear();
    };
  }, []);

  const runDriveSync = useCallback(
    async (folderIdToSync: string, tokenOverride?: string) => {
      const token = tokenOverride ?? getAccessToken();
      if (!token) {
        setSyncStatus({
          kind: 'error',
          message: 'Sign in with Google to sync your Drive catalog.',
        });
        return;
      }
      if (!folderIdToSync.trim()) {
        setFolderModalOpen(true);
        return;
      }

      setSyncStatus({ kind: 'syncing', detail: 'Connecting to Google Drive...' });
      try {
        const snapshot = await syncDriveCatalog(
          token,
          folderIdToSync,
          (detail) => setSyncStatus({ kind: 'syncing', detail }),
        );
        setDriveRootName(snapshot.rootFolderName);
        setNodes(snapshot.nodes);
        setProducts(snapshot.products);
        setCatalogSource('drive');
        setCurrentFolderId(null);
        setCustomTextureUrl(null);
        setCustomTextureName(null);
        setSelectedProductId(snapshot.products[0]?.id ?? null);
        setSyncStatus({
          kind: 'success',
          result: {
            added: snapshot.products.length,
            updated: 0,
            deleted: 0,
            errors: [],
            timestamp: Date.now(),
          },
        });
      } catch (err) {
        if (err instanceof DriveAuthExpiredError) {
          clearCachedToken();
          setAccessToken(null);
        }
        setSyncStatus({
          kind: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Google Drive sync failed. Please try again.',
        });
      }
    },
    [],
  );

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setSyncStatus({ kind: 'idle' });
    try {
      const res = await googleSignIn();
      setUser(res.user);
      setAccessToken(res.accessToken);
      if (driveFolderId.trim()) {
        await runDriveSync(driveFolderId, res.accessToken);
      } else {
        setFolderModalOpen(true);
      }
    } catch (err) {
      if (err instanceof MissingGoogleClientIdError) {
        setFolderModalOpen(true);
      }
      setSyncStatus({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Google Sign-In was cancelled or failed.',
      });
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setSyncStatus({ kind: 'idle' });
  };

  const handleLoadSampleCatalog = async () => {
    const dataset = await buildSampleCatalog();
    setNodes(dataset.nodes);
    setProducts(dataset.products);
    setCatalogSource('sample');
    setCurrentFolderId(null);
    setCustomTextureUrl(null);
    setCustomTextureName(null);
    setSelectedProductId(dataset.products[0]?.id ?? null);
    setSyncStatus({ kind: 'idle' });
  };

  const handleConfirmFolder = (normalizedId: string) => {
    setDriveFolderId(normalizedId);
    try {
      localStorage.setItem(STORAGE_DRIVE_FOLDER_KEY, normalizedId);
    } catch {
      // Ignore storage errors
    }
    setFolderModalOpen(false);
    if (accessToken) {
      void runDriveSync(normalizedId, accessToken);
    }
  };

  // Hydrate full-res Drive image & optional category model.glb when selecting a Drive item
  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  useEffect(() => {
    if (!selectedProduct || selectedProduct.source !== 'drive') return;
    if (!accessToken) return;
    let cancelled = false;

    const hydrate = async () => {
      const updates: Partial<ProductItem> = {};
      const imgKey = `img:${selectedProduct.driveFileId}`;
      const cachedImg = blobCacheRef.current.get(imgKey);

      if (cachedImg) {
        updates.imageUrl = cachedImg;
        updates.downloadState = 'CACHED';
      } else {
        setProducts((prev) =>
          prev.map((p) =>
            p.id === selectedProduct.id
              ? { ...p, downloadState: 'DOWNLOADING' }
              : p,
          ),
        );
        try {
          const url = await downloadDriveFileAsObjectUrl(
            accessToken,
            selectedProduct.driveFileId,
          );
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          blobCacheRef.current.set(imgKey, url);
          updates.imageUrl = url;
          updates.downloadState = 'CACHED';
        } catch (err) {
          if (!cancelled) {
            if (err instanceof DriveAuthExpiredError) {
              clearCachedToken();
              setAccessToken(null);
            }
            setProducts((prev) =>
              prev.map((p) =>
                p.id === selectedProduct.id
                  ? { ...p, downloadState: 'FAILED' }
                  : p,
              ),
            );
          }
          return;
        }
      }

      if (selectedProduct.modelDriveFileId) {
        const modelKey = `glb:${selectedProduct.modelDriveFileId}`;
        if (!blobCacheRef.current.has(modelKey)) {
          try {
            const glbUrl = await downloadDriveFileAsObjectUrl(
              accessToken,
              selectedProduct.modelDriveFileId,
            );
            if (!cancelled) {
              blobCacheRef.current.set(modelKey, glbUrl);
            } else {
              URL.revokeObjectURL(glbUrl);
            }
          } catch {
            // Fall back to bundled model asset if custom GLB download fails
          }
        }
      }

      if (!cancelled && Object.keys(updates).length > 0) {
        setProducts((prev) =>
          prev.map((p) =>
            p.id === selectedProduct.id ? { ...p, ...updates } : p,
          ),
        );
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [selectedProduct?.id, selectedProduct?.source, accessToken]);

  // Breadcrumbs for current folder
  const breadcrumbs = useMemo(() => {
    const chain: CatalogNode[] = [];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    let cursor = currentFolderId;
    while (cursor) {
      const node = byId.get(cursor);
      if (!node) break;
      chain.unshift(node);
      cursor = node.parentId;
    }
    return chain;
  }, [nodes, currentFolderId]);

  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return nodes.filter(
        (n) =>
          n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q),
      );
    }
    return nodes.filter((n) => n.parentId === currentFolderId);
  }, [nodes, currentFolderId, searchQuery]);

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return products.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          p.fullPath.toLowerCase().includes(q),
      );
    }
    if (currentFolderId === null) {
      // Show root-level products if any, or all products when browsing root for quick access
      const directRoot = products.filter((p) => p.parentFolderId === 'ROOT');
      return directRoot.length > 0 ? directRoot : products;
    }
    return products.filter((p) => p.parentFolderId === currentFolderId);
  }, [products, currentFolderId, searchQuery]);

  const resolvedModel = useMemo((): {
    url: string;
    name: string;
    productType: ProductType;
  } => {
    if (modelOverride !== 'auto') {
      if (modelOverride === 'cup') {
        return { url: '/models/cup.glb', name: 'cup.glb', productType: 'CUP' };
      }
      if (modelOverride === 'shirt') {
        return {
          url: '/models/shirt.glb',
          name: 'shirt.glb',
          productType: 'SHIRT',
        };
      }
      return {
        url: 'procedural://pencil',
        name: 'pencil-3d',
        productType: 'PENCIL',
      };
    }

    if (!selectedProduct) {
      return { url: '/models/cup.glb', name: 'cup.glb', productType: 'CUP' };
    }

    if (selectedProduct.modelDriveFileId) {
      const cachedGlb = blobCacheRef.current.get(
        `glb:${selectedProduct.modelDriveFileId}`,
      );
      if (cachedGlb) {
        return {
          url: cachedGlb,
          name: 'model.glb (Drive)',
          productType: selectedProduct.productType,
        };
      }
    }

    if (
      selectedProduct.productType === 'PENCIL' &&
      selectedProduct.modelAsset.endsWith('generic.glb')
    ) {
      return {
        url: 'procedural://pencil',
        name: 'pencil-3d',
        productType: 'PENCIL',
      };
    }

    const fileName = selectedProduct.modelAsset.split('/').pop() ?? 'generic.glb';
    return {
      url: selectedProduct.modelAsset,
      name: fileName,
      productType: selectedProduct.productType,
    };
  }, [modelOverride, selectedProduct]);

  const activeTextureUrl =
    customTextureUrl ??
    selectedProduct?.imageUrl ??
    selectedProduct?.thumbnailUrl ??
    null;

  const activeProductTitle =
    customTextureName ?? selectedProduct?.name ?? 'Select a design';

  const activeDesignKey = customTextureName
    ? `custom:${customTextureName}:${resolvedModel.productType}`
    : selectedProduct
      ? `${selectedProduct.id}:${resolvedModel.productType}`
      : `empty:${resolvedModel.productType}`;

  const handleCopyProductId = async () => {
    if (!selectedProduct) return;
    try {
      await navigator.clipboard.writeText(selectedProduct.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyPrintSpecs = async () => {
    if (!printSpecs) return;
    const lines = [
      `Product: ${activeProductTitle}${selectedProduct ? ` (${selectedProduct.id})` : ''}`,
      `Type: ${printSpecs.productKind.toUpperCase()}`,
      `Base Color: ${printSpecs.baseColorHex}`,
    ];
    if (printSpecs.accentColorHex) {
      lines.push(`Handle & Inside Color: ${printSpecs.accentColorHex}`);
    }
    if (printSpecs.front) {
      const f = printSpecs.front;
      lines.push(
        `Front Print: ${f.widthCm} x ${f.heightCm} cm (Offset X: ${f.offsetXCm >= 0 ? '+' : ''}${f.offsetXCm} cm, Y: ${f.offsetYCm >= 0 ? '+' : ''}${f.offsetYCm} cm${f.preset ? `, Preset: ${f.preset}` : ''})`,
      );
    }
    if (printSpecs.back) {
      const b = printSpecs.back;
      lines.push(
        `Back Print: ${b.widthCm} x ${b.heightCm} cm (Offset X: ${b.offsetXCm >= 0 ? '+' : ''}${b.offsetXCm} cm, Y: ${b.offsetYCm >= 0 ? '+' : ''}${b.offsetYCm} cm)`,
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSpecs(true);
      setTimeout(() => setCopiedSpecs(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleUploadCustomTexture = (objectUrl: string, fileName: string) => {
    if (customTextureUrl) {
      URL.revokeObjectURL(customTextureUrl);
    }
    setCustomTextureUrl(objectUrl);
    setCustomTextureName(fileName);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#catalog"
            onClick={(e) => {
              e.preventDefault();
              setCurrentFolderId(null);
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-md bg-slate-950 p-1">
              <img
                src="/images/logo_dracos.png"
                alt="Dracos"
                className="h-full w-full object-contain"
              />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              Dracos
            </span>
          </a>

          {/* Zone 2: Concise Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() =>
                catalogSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
              }
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4"
            >
              Catalog
            </button>
            <button
              type="button"
              onClick={() =>
                studioSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
              }
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4"
            >
              3D Studio
            </button>
            <button
              type="button"
              onClick={() => setFolderModalOpen(true)}
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4"
            >
              Drive Folder
            </button>
            <button
              type="button"
              onClick={() => setGuideModalOpen(true)}
              className="whitespace-nowrap shrink-0 hover:text-slate-900 hover:underline underline-offset-4"
            >
              GitHub & Android
            </button>
          </nav>

          {/* Zone 3: Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            {accessToken ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => runDriveSync(driveFolderId)}
                  disabled={syncStatus.kind === 'syncing'}
                  className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      syncStatus.kind === 'syncing' ? 'animate-spin' : ''
                    }`}
                  />
                  <span>
                    {syncStatus.kind === 'syncing' ? 'Syncing...' : 'Sync Drive'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title={user?.email ?? 'Sign out'}
                  className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  aria-label="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <GoogleSignInButton
                onClick={handleSignIn}
                disabled={isSigningIn}
                label={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
              />
            )}
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="mx-auto max-w-[1440px] px-6 py-6">
        {/* Sync Status Banner (only shown on real sync activity or errors) */}
        {syncStatus.kind === 'error' && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span>{syncStatus.message}</span>
            <button
              type="button"
              onClick={() => setSyncStatus({ kind: 'idle' })}
              className="text-xs font-semibold text-red-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {syncStatus.kind === 'syncing' && (
          <div className="mb-5 flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm text-blue-900">
            <RefreshCw className="h-4 w-4 animate-spin text-blue-700" />
            <span>{syncStatus.detail ?? 'Syncing Google Drive catalog...'}</span>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          {/* Left Column: Hierarchical Drive Catalog */}
          <section
            ref={catalogSectionRef}
            id="catalog"
            className="space-y-5 lg:col-span-5"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                  Design Catalog
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  {catalogSource === 'drive'
                    ? `${driveRootName} · ${products.length} designs synced`
                    : `Sample Print Assets · ${products.length} bundled designs`}
                </p>
              </div>

              {/* Segmented Source Switcher */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                <button
                  type="button"
                  onClick={handleLoadSampleCatalog}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    catalogSource === 'sample'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sample Assets
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!accessToken) {
                      void handleSignIn();
                    } else if (!driveFolderId) {
                      setFolderModalOpen(true);
                    } else {
                      void runDriveSync(driveFolderId);
                    }
                  }}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    catalogSource === 'drive'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Google Drive
                </button>
              </div>
            </div>

            {/* Search + Folder Config Row */}
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search designs, folders, or product ID..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setFolderModalOpen(true)}
                className="whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {driveFolderId ? 'Change Folder' : 'Set Drive Folder'}
              </button>
            </div>

            {/* Breadcrumbs */}
            <nav
              aria-label="Folder breadcrumbs"
              className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500"
            >
              <button
                type="button"
                onClick={() => setCurrentFolderId(null)}
                className={`hover:text-slate-900 ${
                  currentFolderId === null ? 'text-slate-900 font-semibold' : ''
                }`}
              >
                {catalogSource === 'drive' ? driveRootName : 'All Categories'}
              </button>
              {breadcrumbs.map((crumb, idx) => (
                <span key={crumb.id} className="inline-flex items-center gap-1.5">
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(crumb.id)}
                    className={`hover:text-slate-900 ${
                      idx === breadcrumbs.length - 1
                        ? 'font-semibold text-slate-900'
                        : ''
                    }`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>

            {/* Folders List */}
            {visibleFolders.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Categories
                </h2>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {visibleFolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        setCurrentFolderId(folder.id);
                        setSearchQuery('');
                      }}
                      className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70"
                    >
                      <Folder className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {folder.name}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                          {folder.childCount} subfolders · {folder.productCount}{' '}
                          designs
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Designs Grid */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                  Designs
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {visibleProducts.length} items
                </span>
              </div>

              {visibleProducts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <ImageIcon className="mx-auto h-7 w-7 text-slate-400" />
                  <p className="mt-2 text-sm font-medium text-slate-800">
                    No designs in this folder
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Open a subfolder or sync a Google Drive folder containing PNG/JPEG designs.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {visibleProducts.map((product) => {
                    const isSelected =
                      product.id === selectedProduct?.id && !customTextureUrl;
                    const thumbSrc = product.imageUrl ?? product.thumbnailUrl;
                    return (
                      <button
                        key={product.id}
                        type="button"
                        onClick={() => {
                          if (customTextureUrl) {
                            URL.revokeObjectURL(customTextureUrl);
                            setCustomTextureUrl(null);
                            setCustomTextureName(null);
                          }
                          setSelectedProductId(product.id);
                          setModelOverride('auto');
                        }}
                        className={`group flex flex-col overflow-hidden rounded-xl border bg-white text-left transition-all ${
                          isSelected
                            ? 'border-blue-700 ring-2 ring-blue-700/15'
                            : 'border-slate-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-sm'
                        }`}
                      >
                        <div className="aspect-square w-full overflow-hidden bg-slate-100">
                          {thumbSrc ? (
                            <img
                              src={thumbSrc}
                              alt={product.name}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain p-2 transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center">
                              <ImageIcon className="h-6 w-6 text-slate-400" />
                              <span className="line-clamp-2 text-[11px] font-medium text-slate-600">
                                {product.name}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="border-t border-slate-100 p-2.5">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {product.name}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">
                            {product.fullPath.split('/').slice(0, -1).join(' / ') ||
                              'Root'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Interactive 3D Product Studio */}
          <section
            ref={studioSectionRef}
            id="studio"
            className="space-y-4 lg:sticky lg:top-20 lg:col-span-7"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                  {activeProductTitle}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {customTextureName
                    ? 'Local test texture · 3D live preview'
                    : selectedProduct
                      ? `${selectedProduct.fullPath} · ${resolvedModel.name}`
                      : 'Interactive 3D GLB product preview'}
                </p>
              </div>

              {/* 3D Model Target Selector */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                {(
                  [
                    ['auto', 'Auto'],
                    ['cup', 'Mug'],
                    ['shirt', 'Shirt'],
                    ['pencil', 'Pencil'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setModelOverride(key)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      modelOverride === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-[460px] lg:h-[560px]">
              <Product3DPreview
                designKey={activeDesignKey}
                modelUrl={resolvedModel.url}
                modelName={resolvedModel.name}
                textureUrl={activeTextureUrl}
                productType={resolvedModel.productType}
                productName={activeProductTitle}
                onUploadCustomTexture={handleUploadCustomTexture}
                onPrintSpecsChange={setPrintSpecs}
              />
            </div>

            {/* Product & Print Specification Footer */}
            {(selectedProduct || printSpecs) && (
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3">
                {selectedProduct && (
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Product ID
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <span className="truncate font-mono text-xs font-medium text-slate-900">
                        {selectedProduct.id}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyProductId}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        {copiedId ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {printSpecs && (
                  <div className={selectedProduct ? '' : 'sm:col-span-2'}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 uppercase">
                        Production Print Specs
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyPrintSpecs}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        {copiedSpecs ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy Specs</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="mt-1 space-y-0.5 text-xs text-slate-800 tabular-nums">
                      {printSpecs.front && (
                        <div>
                          {printSpecs.productKind === 'shirt' ? 'Front: ' : 'Print: '}
                          <span className="font-semibold">
                            {printSpecs.front.widthCm} × {printSpecs.front.heightCm} cm
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            ({printSpecs.front.offsetXCm >= 0 ? '+' : ''}
                            {printSpecs.front.offsetXCm},{' '}
                            {printSpecs.front.offsetYCm >= 0 ? '+' : ''}
                            {printSpecs.front.offsetYCm} cm)
                          </span>
                        </div>
                      )}
                      {printSpecs.back && (
                        <div>
                          Back:{' '}
                          <span className="font-semibold">
                            {printSpecs.back.widthCm} × {printSpecs.back.heightCm} cm
                          </span>
                          <span className="text-slate-500">
                            {' '}
                            ({printSpecs.back.offsetXCm >= 0 ? '+' : ''}
                            {printSpecs.back.offsetXCm},{' '}
                            {printSpecs.back.offsetYCm >= 0 ? '+' : ''}
                            {printSpecs.back.offsetYCm} cm)
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-sm border border-slate-300"
                            style={{ backgroundColor: printSpecs.baseColorHex }}
                          />
                          Base {printSpecs.baseColorHex}
                        </span>
                        {printSpecs.accentColorHex && (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-sm border border-slate-300"
                              style={{ backgroundColor: printSpecs.accentColorHex }}
                            />
                            Glaze {printSpecs.accentColorHex}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {selectedProduct && (
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 uppercase">
                      Sync State
                    </div>
                    <div className="mt-1 text-xs font-medium text-slate-800">
                      {selectedProduct.downloadState === 'CACHED' && 'Ready for preview'}
                      {selectedProduct.downloadState === 'DOWNLOADING' &&
                        'Downloading from Drive...'}
                      {selectedProduct.downloadState === 'PENDING' &&
                        'Pending download'}
                      {selectedProduct.downloadState === 'FAILED' &&
                        'Download failed'}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <DriveFolderModal
        open={folderModalOpen}
        initialFolderId={driveFolderId}
        accessToken={accessToken}
        onClose={() => setFolderModalOpen(false)}
        onConfirmFolder={handleConfirmFolder}
      />

      <WorkspaceGuideModal
        open={guideModalOpen}
        onClose={() => setGuideModalOpen(false)}
      />
    </div>
  );
}
