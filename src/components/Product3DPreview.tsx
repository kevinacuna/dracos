import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  Grid,
  Move,
  Palette,
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ProductType } from '../types/dracos';
import {
  buildProceduralPencilScene,
  GENERIC_DEFAULT_PLACEMENT,
  MUG_DEFAULT_PLACEMENT,
  PENCIL_DEFAULT_PLACEMENT,
  prepareModelPrintArea,
  SHIRT_PRESET_PLACEMENTS,
  type DesignPlacement,
  type DetectedPrintZone,
  type PrintSurfaceInfo,
  type ShirtPlacementPreset,
} from '../lib/modelPrintArea';
import {
  loadSavedDesignConfig,
  saveDesignConfig,
} from '../lib/placementStorage';
import {
  createActiveDesignSurface,
  redrawDesignSurface,
  resolveBaseColorHex,
  type ActiveDesignSurface,
  type BaseColorMode,
} from '../lib/textureMapper';

type CameraPreset = 'threeQuarter' | 'front' | 'side' | 'top';

export interface PrintSpecSummary {
  productKind: DetectedPrintZone['kind'];
  baseColorHex: string;
  accentColorHex?: string | null;
  front?: {
    widthCm: number;
    heightCm: number;
    offsetXCm: number;
    offsetYCm: number;
    preset?: ShirtPlacementPreset;
  } | null;
  back?: {
    widthCm: number;
    heightCm: number;
    offsetXCm: number;
    offsetYCm: number;
  } | null;
}

interface Product3DPreviewProps {
  designKey: string;
  modelUrl: string;
  modelName: string;
  textureUrl: string | null;
  productType: ProductType;
  productName: string;
  onUploadCustomTexture?: (objectUrl: string, fileName: string) => void;
  onPrintSpecsChange?: (specs: PrintSpecSummary | null) => void;
}

const PRESET_OFFSETS: Record<ProductType, Record<CameraPreset, THREE.Vector3>> = {
  CUP: {
    threeQuarter: new THREE.Vector3(1.12, 0.44, 0.98),
    front: new THREE.Vector3(0.68, 0.22, 1.32),
    side: new THREE.Vector3(-1.35, 0.24, 0.62),
    top: new THREE.Vector3(0.0, 1.55, 0.25),
  },
  SHIRT: {
    threeQuarter: new THREE.Vector3(0.75, 0.35, 1.25),
    front: new THREE.Vector3(0.0, 0.16, 1.48),
    side: new THREE.Vector3(1.45, 0.18, 0.0),
    top: new THREE.Vector3(0.0, 1.55, 0.25),
  },
  PENCIL: {
    threeQuarter: new THREE.Vector3(0.28, 0.22, 0.68),
    front: new THREE.Vector3(0.0, 0.04, 0.72),
    side: new THREE.Vector3(0.74, 0.14, 0.22),
    top: new THREE.Vector3(0.0, 0.72, 0.12),
  },
  GENERIC: {
    threeQuarter: new THREE.Vector3(1.12, 0.44, 0.98),
    front: new THREE.Vector3(0.68, 0.22, 1.32),
    side: new THREE.Vector3(-1.35, 0.24, 0.62),
    top: new THREE.Vector3(0.0, 1.55, 0.25),
  },
};

const SHIRT_BACK_CAMERA = new THREE.Vector3(0.0, 0.16, -1.48);

const SHIRT_PRESET_LABELS: Array<[ShirtPlacementPreset, string]> = [
  ['middle', 'Middle'],
  ['leftChest', 'Left Chest'],
  ['rightChest', 'Right Chest'],
  ['back', 'Back'],
];

const BASE_SWATCHES: Array<{ label: string; hex: string }> = [
  { label: 'White', hex: '#ffffff' },
  { label: 'Cream', hex: '#f5f0e6' },
  { label: 'Heather', hex: '#cbd5e1' },
  { label: 'Black', hex: '#14171c' },
  { label: 'Navy', hex: '#1e293b' },
  { label: 'Royal', hex: '#1d4ed8' },
  { label: 'Crimson', hex: '#b91c1c' },
  { label: 'Forest', hex: '#166534' },
];

const MUG_ACCENT_SWATCHES: Array<{ label: string; hex: string | null }> = [
  { label: 'Match', hex: null },
  { label: 'Black', hex: '#14171c' },
  { label: 'Crimson', hex: '#dc2626' },
  { label: 'Cobalt', hex: '#2563eb' },
  { label: 'Forest', hex: '#16a34a' },
  { label: 'Amber', hex: '#f59e0b' },
  { label: 'Pink', hex: '#ec4899' },
];

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      8,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.12)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function defaultPlacementForZone(
  kind: DetectedPrintZone['kind'],
  shirtPreset: ShirtPlacementPreset,
): DesignPlacement {
  if (kind === 'shirt') {
    return { ...SHIRT_PRESET_PLACEMENTS[shirtPreset] };
  }
  if (kind === 'mug') {
    return { ...MUG_DEFAULT_PLACEMENT };
  }
  if (kind === 'pencil') {
    return { ...PENCIL_DEFAULT_PLACEMENT };
  }
  return { ...GENERIC_DEFAULT_PLACEMENT };
}

export function Product3DPreview({
  designKey,
  modelUrl,
  modelName,
  textureUrl,
  productType,
  productName,
  onUploadCustomTexture,
  onPrintSpecsChange,
}: Product3DPreviewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backFileInputRef = useRef<HTMLInputElement | null>(null);

  const [activePreset, setActivePreset] = useState<CameraPreset>('threeQuarter');
  const [autoRotate, setAutoRotate] = useState(false);
  const [baseMode, setBaseMode] = useState<BaseColorMode>('auto');
  const [customBaseHex, setCustomBaseHex] = useState<string>('#1e293b');
  const [mugAccentHex, setMugAccentHex] = useState<string | null>(null);
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false);

  const [moveMode, setMoveMode] = useState(false);
  const [showSafeZone, setShowSafeZone] = useState(true);
  const [hoverPrintable, setHoverPrintable] = useState(false);
  const [shirtPreset, setShirtPreset] = useState<ShirtPlacementPreset>('middle');
  const [artScale, setArtScale] = useState<number>(0.96);

  const [backCustomBlobUrl, setBackCustomBlobUrl] = useState<string | null>(null);
  const [backSameAsFront, setBackSameAsFront] = useState(false);

  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [show2DOverlay, setShow2DOverlay] = useState(false);
  const [loadingModel, setLoadingModel] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [detectedZone, setDetectedZone] = useState<DetectedPrintZone | null>(
    null,
  );
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(
    null,
  );

  const moveModeRef = useRef(moveMode);
  moveModeRef.current = moveMode;

  const showSafeZoneRef = useRef(showSafeZone);
  showSafeZoneRef.current = showSafeZone;

  const designKeyRef = useRef(designKey);
  designKeyRef.current = designKey;

  const productNameRef = useRef(productName);
  productNameRef.current = productName;

  const onPrintSpecsChangeRef = useRef(onPrintSpecsChange);
  onPrintSpecsChangeRef.current = onPrintSpecsChange;

  const backCustomBlobRef = useRef<string | null>(null);

  // Restore saved placement & color preferences when switching designs
  useEffect(() => {
    const saved = loadSavedDesignConfig(designKey);
    if (backCustomBlobRef.current) {
      URL.revokeObjectURL(backCustomBlobRef.current);
      backCustomBlobRef.current = null;
    }
    setBackCustomBlobUrl(null);
    if (saved) {
      setBaseMode(saved.baseMode ?? 'auto');
      if (saved.customBaseHex) setCustomBaseHex(saved.customBaseHex);
      setMugAccentHex(saved.mugAccentHex ?? null);
      setShirtPreset(saved.shirtPreset ?? 'middle');
      setBackSameAsFront(Boolean(saved.backSameAsFront));
    } else {
      setBaseMode('auto');
      setMugAccentHex(null);
      setShirtPreset('middle');
      setBackSameAsFront(false);
    }
  }, [designKey]);

  // Revoke back blob URL on unmount
  useEffect(() => {
    return () => {
      if (backCustomBlobRef.current) {
        URL.revokeObjectURL(backCustomBlobRef.current);
        backCustomBlobRef.current = null;
      }
    };
  }, []);

  const resolvedBackTextureUrl =
    backCustomBlobUrl ?? (backSameAsFront ? textureUrl : null);

  const sceneApiRef = useRef<{
    setPreset: (preset: CameraPreset) => void;
    setAutoRotate: (enabled: boolean) => void;
    setMoveMode: (enabled: boolean) => void;
    setShowSafeZone: (enabled: boolean) => void;
    applyShirtPreset: (preset: ShirtPlacementPreset) => void;
    setArtScale: (nextScale: number) => void;
    resetPlacement: () => void;
    exportPng: () => void;
    syncScene: (params: {
      nextDesignKey: string;
      nextModelUrl: string;
      nextFrontTextureUrl: string | null;
      nextBackTextureUrl: string | null;
      nextProductType: ProductType;
      nextBaseMode: BaseColorMode;
      nextCustomBaseHex: string;
      nextMugAccentHex: string | null;
      nextShirtPreset: ShirtPlacementPreset;
    }) => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let disposed = false;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let autoRotateEnabled = false;
    let lastTime = performance.now();

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 360);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f5f9);
    scene.fog = new THREE.Fog(0xf1f5f9, 5, 16);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 50);
    const initialOffset = PRESET_OFFSETS[productType].threeQuarter;
    camera.position.copy(initialOffset);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'WebGL is unavailable in this browser.',
      );
      setLoadingModel(false);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener(
      'webglcontextrestored',
      handleContextRestored,
    );

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(
      new RoomEnvironment(),
      0.04,
    ).texture;
    scene.environment = envTexture;
    pmremGenerator.dispose();

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.72);
    hemiLight.position.set(0, 5, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.35);
    keyLight.position.set(2.4, 3.8, 2.8);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 1.6;
    keyLight.shadow.camera.bottom = -1.6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.85);
    rimLight.position.set(-2.5, 2.0, -3.0);
    scene.add(rimLight);

    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.75),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.75,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.5;
    scene.add(shadowPlane);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.minDistance = 0.85;
    controls.maxDistance = 4.2;
    controls.minPolarAngle = 0.15;
    controls.maxPolarAngle = Math.PI * 0.52;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 1.8;

    let cameraTargetGoal: THREE.Vector3 | null = null;
    const _targetCenter = new THREE.Vector3(0, 0, 0);
    const _curDir = new THREE.Vector3();
    const _goalDir = new THREE.Vector3();

    controls.addEventListener('start', () => {
      cameraTargetGoal = null;
    });

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function stepAndRender(now: number): boolean {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      let needsAnotherFrame = false;

      if (cameraTargetGoal) {
        const targetRadius = cameraTargetGoal.length();
        const curRadius = camera.position.length();
        const nextRadius = THREE.MathUtils.damp(curRadius, targetRadius, 7, dt);

        _curDir.copy(camera.position).normalize();
        _goalDir.copy(cameraTargetGoal).normalize();
        if (_curDir.dot(_goalDir) < -0.995) {
          _curDir.x += 0.08;
          _curDir.normalize();
        }
        _curDir.lerp(_goalDir, 1 - Math.exp(-7 * dt)).normalize();
        camera.position.copy(_curDir.multiplyScalar(nextRadius));

        controls.target.lerp(_targetCenter, Math.min(1, dt * 8));
        if (camera.position.distanceTo(cameraTargetGoal) < 0.006) {
          camera.position.copy(cameraTargetGoal);
          cameraTargetGoal = null;
        } else {
          needsAnotherFrame = true;
        }
      }

      const controlsMoving = controls.update();
      if (controlsMoving || autoRotateEnabled) {
        needsAnotherFrame = true;
      }

      renderer.render(scene, camera);
      return needsAnotherFrame;
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const keepGoing = stepAndRender(now);
        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || keepGoing)) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', () => {
      requestRender();
    });

    const gltfLoader = new GLTFLoader();
    let currentGroup: THREE.Group | null = null;
    let currentPrintZone: DetectedPrintZone | null = null;
    let frontSurfaceData: ActiveDesignSurface | null = null;
    let backSurfaceData: ActiveDesignSurface | null = null;

    let loadedModelUrl = '';
    let loadedDesignKey = '';
    let lastFrontTextureUrl: string | null = null;
    let lastBackTextureUrl: string | null = null;
    let lastBaseMode: BaseColorMode = baseMode;
    let lastCustomBaseHex = customBaseHex;
    let lastMugAccentHex: string | null = mugAccentHex;
    let activeProductType: ProductType = productType;
    let activeShirtPreset: ShirtPlacementPreset = 'middle';

    let frontPlacement: DesignPlacement = { ...MUG_DEFAULT_PLACEMENT };
    let backPlacement: DesignPlacement = { ...SHIRT_PRESET_PLACEMENTS.back };
    let loadSeq = 0;

    function isEditingBack(): boolean {
      return (
        currentPrintZone?.kind === 'shirt' &&
        activeShirtPreset === 'back' &&
        Boolean(currentPrintZone.backSurface)
      );
    }

    function getActiveSurfaceData(): ActiveDesignSurface | null {
      return isEditingBack() ? backSurfaceData : frontSurfaceData;
    }

    function getActivePlacement(): DesignPlacement {
      return isEditingBack() ? backPlacement : frontPlacement;
    }

    function setActivePlacement(next: DesignPlacement) {
      if (isEditingBack()) {
        backPlacement = next;
      } else {
        frontPlacement = next;
      }
    }

    function shouldShowGuideOnSide(side: 'front' | 'back'): boolean {
      if (!moveModeRef.current || !showSafeZoneRef.current) return false;
      return isEditingBack() ? side === 'back' : side === 'front';
    }

    function publishPrintSpecs() {
      const cb = onPrintSpecsChangeRef.current;
      if (!cb || !currentPrintZone) {
        cb?.(null);
        return;
      }
      const effectiveBaseHex =
        frontSurfaceData?.baseColorHex ??
        backSurfaceData?.baseColorHex ??
        resolveBaseColorHex(null, lastBaseMode, lastCustomBaseHex);

      cb({
        productKind: currentPrintZone.kind,
        baseColorHex: effectiveBaseHex,
        accentColorHex:
          currentPrintZone.kind === 'mug' && currentPrintZone.hasAccentZone
            ? lastMugAccentHex ?? effectiveBaseHex
            : null,
        front: frontSurfaceData
          ? {
              widthCm: frontSurfaceData.lastMetrics.artWidthCm,
              heightCm: frontSurfaceData.lastMetrics.artHeightCm,
              offsetXCm: frontSurfaceData.lastMetrics.offsetXCm,
              offsetYCm: frontSurfaceData.lastMetrics.offsetYCm,
              preset:
                currentPrintZone.kind === 'shirt'
                  ? activeShirtPreset === 'back'
                    ? undefined
                    : activeShirtPreset
                  : undefined,
            }
          : null,
        back: backSurfaceData
          ? {
              widthCm: backSurfaceData.lastMetrics.artWidthCm,
              heightCm: backSurfaceData.lastMetrics.artHeightCm,
              offsetXCm: backSurfaceData.lastMetrics.offsetXCm,
              offsetYCm: backSurfaceData.lastMetrics.offsetYCm,
            }
          : null,
      });
    }

    function disposeSurface(side: 'front' | 'back') {
      if (side === 'front' && frontSurfaceData) {
        frontSurfaceData.texture.dispose();
        frontSurfaceData = null;
      }
      if (side === 'back' && backSurfaceData) {
        backSurfaceData.texture.dispose();
        backSurfaceData = null;
      }
    }

    function disposeCurrentModel() {
      disposeSurface('front');
      disposeSurface('back');
      currentPrintZone = null;
      if (!currentGroup) return;
      scene.remove(currentGroup);
      currentGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          m.dispose();
        }
      });
      currentGroup = null;
    }

    function applyMaterialsToGroup(
      group: THREE.Group,
      zone: DetectedPrintZone,
      baseColorHex: string,
      accentHex: string | null,
    ) {
      const frontMesh = zone.frontSurface.mesh;
      const backMesh = zone.backSurface?.mesh ?? null;
      const resolvedAccent = accentHex ?? baseColorHex;

      group.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;

        const baseMat = mesh.userData.dracosBaseMaterial as
          | THREE.MeshStandardMaterial
          | undefined;
        const printMat = mesh.userData.dracosPrintMaterial as
          | THREE.MeshStandardMaterial
          | undefined;
        const accentMat = mesh.userData.dracosAccentMaterial as
          | THREE.MeshStandardMaterial
          | undefined;

        if (baseMat && baseMat !== printMat) {
          baseMat.color.set(baseColorHex);
          baseMat.map = null;
          baseMat.needsUpdate = true;
        }
        if (accentMat) {
          accentMat.color.set(resolvedAccent);
          accentMat.map = null;
          accentMat.needsUpdate = true;
        }
        if (printMat) {
          let sideTex: THREE.Texture | null = null;
          if (mesh === frontMesh) {
            sideTex = frontSurfaceData?.texture ?? null;
          } else if (backMesh && mesh === backMesh) {
            sideTex = backSurfaceData?.texture ?? null;
          }
          printMat.map = sideTex;
          printMat.color.set(sideTex ? '#ffffff' : baseColorHex);
          printMat.needsUpdate = true;
        }
      });
    }

    async function syncSideSurface(
      side: 'front' | 'back',
      surfaceInfo: PrintSurfaceInfo,
      zoneKind: DetectedPrintZone['kind'],
      texUrl: string | null,
      placement: DesignPlacement,
      nextBaseMode: BaseColorMode,
      nextCustomBaseHex: string,
      seq: number,
    ): Promise<DesignPlacement> {
      const existing = side === 'front' ? frontSurfaceData : backSurfaceData;

      if (!texUrl) {
        disposeSurface(side);
        return placement;
      }

      // Reuse already-decoded image/canvas if URL & surface match (fast color or placement update)
      if (existing && existing.imageUrl === texUrl && existing.surface.mesh === surfaceInfo.mesh) {
        const nextHex = resolveBaseColorHex(
          existing.image,
          nextBaseMode,
          nextCustomBaseHex,
        );
        const clamped = redrawDesignSurface(existing, placement, {
          showSafeZone: shouldShowGuideOnSide(side),
          baseColorHex: nextHex,
        });
        return clamped;
      }

      const { surfaceData, clampedPlacement } = await createActiveDesignSurface(
        texUrl,
        zoneKind,
        surfaceInfo,
        nextBaseMode,
        nextCustomBaseHex,
        placement,
        renderer.capabilities.getMaxAnisotropy(),
        { showSafeZone: shouldShowGuideOnSide(side) },
      );

      if (disposed || seq !== loadSeq) {
        surfaceData.texture.dispose();
        return clampedPlacement;
      }

      disposeSurface(side);
      if (side === 'front') {
        frontSurfaceData = surfaceData;
      } else {
        backSurfaceData = surfaceData;
      }
      return clampedPlacement;
    }

    async function syncSurfacesAndMaterials(
      group: THREE.Group,
      zone: DetectedPrintZone,
      frontTexUrl: string | null,
      backTexUrl: string | null,
      nextBaseMode: BaseColorMode,
      nextCustomBaseHex: string,
      nextMugAccentHex: string | null,
      seq: number,
    ) {
      lastFrontTextureUrl = frontTexUrl;
      lastBackTextureUrl = backTexUrl;
      lastBaseMode = nextBaseMode;
      lastCustomBaseHex = nextCustomBaseHex;
      lastMugAccentHex = nextMugAccentHex;

      try {
        frontPlacement = await syncSideSurface(
          'front',
          zone.frontSurface,
          zone.kind,
          frontTexUrl,
          frontPlacement,
          nextBaseMode,
          nextCustomBaseHex,
          seq,
        );
        if (disposed || seq !== loadSeq) return;

        if (zone.kind === 'shirt' && zone.backSurface) {
          backPlacement = await syncSideSurface(
            'back',
            zone.backSurface,
            zone.kind,
            backTexUrl,
            backPlacement,
            nextBaseMode,
            nextCustomBaseHex,
            seq,
          );
          if (disposed || seq !== loadSeq) return;
        } else {
          disposeSurface('back');
        }

        const effectiveBaseHex =
          frontSurfaceData?.baseColorHex ??
          backSurfaceData?.baseColorHex ??
          resolveBaseColorHex(null, nextBaseMode, nextCustomBaseHex);

        // Ensure back surface canvas background matches front fabric hex in Auto mode
        if (
          frontSurfaceData &&
          backSurfaceData &&
          backSurfaceData.baseColorHex !== effectiveBaseHex
        ) {
          backPlacement = redrawDesignSurface(backSurfaceData, backPlacement, {
            showSafeZone: shouldShowGuideOnSide('back'),
            baseColorHex: effectiveBaseHex,
          });
        }

        applyMaterialsToGroup(group, zone, effectiveBaseHex, nextMugAccentHex);

        const activeSurface = getActiveSurfaceData();
        setArtScale(getActivePlacement().boxScale);
        setImageDims(
          activeSurface
            ? { w: activeSurface.imageWidth, h: activeSurface.imageHeight }
            : null,
        );
        publishPrintSpecs();
        requestRender();
      } catch (err) {
        if (!disposed && seq === loadSeq) {
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Could not map design texture onto 3D model.',
          );
        }
      }
    }

    async function syncScene({
      nextDesignKey,
      nextModelUrl,
      nextFrontTextureUrl,
      nextBackTextureUrl,
      nextProductType,
      nextBaseMode,
      nextCustomBaseHex,
      nextMugAccentHex,
      nextShirtPreset,
    }: {
      nextDesignKey: string;
      nextModelUrl: string;
      nextFrontTextureUrl: string | null;
      nextBackTextureUrl: string | null;
      nextProductType: ProductType;
      nextBaseMode: BaseColorMode;
      nextCustomBaseHex: string;
      nextMugAccentHex: string | null;
      nextShirtPreset: ShirtPlacementPreset;
    }) {
      const seq = ++loadSeq;
      activeProductType = nextProductType;
      activeShirtPreset = nextShirtPreset;
      setRenderError(null);

      const designChanged = nextDesignKey !== loadedDesignKey;
      const modelChanged = nextModelUrl !== loadedModelUrl || !currentGroup || !currentPrintZone;

      if (!modelChanged && currentGroup && currentPrintZone) {
        if (designChanged) {
          loadedDesignKey = nextDesignKey;
          const saved = loadSavedDesignConfig(nextDesignKey);
          frontPlacement =
            saved?.frontPlacement ??
            defaultPlacementForZone(
              currentPrintZone.kind,
              nextShirtPreset === 'back' ? 'middle' : nextShirtPreset,
            );
          backPlacement =
            saved?.backPlacement ?? { ...SHIRT_PRESET_PLACEMENTS.back };
        }
        await syncSurfacesAndMaterials(
          currentGroup,
          currentPrintZone,
          nextFrontTextureUrl,
          nextBackTextureUrl,
          nextBaseMode,
          nextCustomBaseHex,
          nextMugAccentHex,
          seq,
        );
        return;
      }

      setLoadingModel(true);
      try {
        let root: THREE.Group;
        let zone: DetectedPrintZone;

        if (nextModelUrl === 'procedural://pencil') {
          const built = buildProceduralPencilScene();
          root = built.root;
          zone = built.zone;
        } else {
          const gltf = await new Promise<{ scene: THREE.Group }>(
            (resolve, reject) => {
              gltfLoader.load(nextModelUrl, resolve, undefined, reject);
            },
          );
          if (disposed || seq !== loadSeq) return;
          root = gltf.scene;
          zone = prepareModelPrintArea(root, nextProductType, nextModelUrl);
        }

        if (disposed || seq !== loadSeq) return;
        disposeCurrentModel();

        currentPrintZone = zone;
        setDetectedZone(zone);
        loadedDesignKey = nextDesignKey;

        const saved = loadSavedDesignConfig(nextDesignKey);
        if (zone.kind === 'shirt') {
          const restoredPreset = saved?.shirtPreset ?? 'middle';
          activeShirtPreset = restoredPreset;
          setShirtPreset(restoredPreset);
          frontPlacement =
            saved?.frontPlacement ??
            defaultPlacementForZone(
              'shirt',
              restoredPreset === 'back' ? 'middle' : restoredPreset,
            );
          backPlacement =
            saved?.backPlacement ?? { ...SHIRT_PRESET_PLACEMENTS.back };
        } else {
          activeShirtPreset = 'middle';
          frontPlacement =
            saved?.frontPlacement ?? defaultPlacementForZone(zone.kind, 'middle');
          backPlacement = { ...SHIRT_PRESET_PLACEMENTS.back };
        }

        setArtScale(getActivePlacement().boxScale);

        // Uniform normalization only — never stretch or resize mesh proportions
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 1.0 / maxDim;

        root.scale.setScalar(scale);
        root.position.set(
          -center.x * scale,
          -center.y * scale,
          -center.z * scale,
        );

        const scaledBox = new THREE.Box3().setFromObject(root);
        shadowPlane.position.y = scaledBox.min.y - (zone.kind === 'pencil' ? 0.06 : 0.015);
        controls.minDistance = zone.kind === 'pencil' ? 0.42 : 0.85;

        root.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = !isSoftwareGl;
        });

        currentGroup = root;
        loadedModelUrl = nextModelUrl;
        scene.add(root);

        const home =
          zone.kind === 'shirt' && activeShirtPreset === 'back' && zone.backSurface
            ? SHIRT_BACK_CAMERA
            : PRESET_OFFSETS[nextProductType].threeQuarter;
        camera.position.copy(home);
        controls.target.set(0, 0, 0);
        controls.update();

        await syncSurfacesAndMaterials(
          root,
          zone,
          nextFrontTextureUrl,
          nextBackTextureUrl,
          nextBaseMode,
          nextCustomBaseHex,
          nextMugAccentHex,
          seq,
        );

        if (!disposed && seq === loadSeq) {
          setLoadingModel(false);
          if (!isSoftwareGl) {
            renderer.compile(scene, camera);
          }
          requestRender();
        }
      } catch (err) {
        if (!disposed && seq === loadSeq) {
          setLoadingModel(false);
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Failed to load 3D product model.',
          );
        }
      }
    }

    function persistCurrentPlacement() {
      const key = designKeyRef.current;
      if (!key) return;
      saveDesignConfig(key, {
        shirtPreset: activeShirtPreset,
        frontPlacement: { ...frontPlacement },
        backPlacement: { ...backPlacement },
      });
    }

    function redrawActiveGuidesOnly() {
      if (frontSurfaceData) {
        frontPlacement = redrawDesignSurface(frontSurfaceData, frontPlacement, {
          showSafeZone: shouldShowGuideOnSide('front'),
        });
      }
      if (backSurfaceData) {
        backPlacement = redrawDesignSurface(backSurfaceData, backPlacement, {
          showSafeZone: shouldShowGuideOnSide('back'),
        });
      }
      requestRender();
    }

    // Raycasted outer-surface drag for Move Art mode (never escapes to handle/sleeves/inner wall/ferrule)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let dragState: { pointerId: number; lastUv: THREE.Vector2 } | null = null;
    let lastHoverCheck = 0;

    function hitActivePrintableOuterSurface(
      clientX: number,
      clientY: number,
    ): THREE.Intersection | null {
      const activeSurface = getActiveSurfaceData();
      if (!currentGroup || !activeSurface) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(currentGroup, true);
      if (hits.length === 0) return null;

      // Closest visible hit must be the active outer printable mesh + group 1 (when multi-material)
      const firstHit = hits[0];
      const targetMesh = activeSurface.surface.mesh;
      if (firstHit.object !== targetMesh || !firstHit.uv) {
        return null;
      }
      if (Array.isArray(targetMesh.material)) {
        if (firstHit.face?.materialIndex !== 1) {
          return null;
        }
      }
      return firstHit;
    }

    const onPointerDown = (e: PointerEvent) => {
      if (!moveModeRef.current || e.button !== 0) return;
      const hit = hitActivePrintableOuterSurface(e.clientX, e.clientY);
      if (!hit || !hit.uv) return;
      dragState = {
        pointerId: e.pointerId,
        lastUv: hit.uv.clone(),
      };
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure
      }
      e.preventDefault();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!moveModeRef.current) {
        if (dragState) dragState = null;
        return;
      }

      const activeSurface = getActiveSurfaceData();
      if (dragState && e.pointerId === dragState.pointerId && activeSurface) {
        const hit = hitActivePrintableOuterSurface(e.clientX, e.clientY);
        if (!hit || !hit.uv) return;

        const du = hit.uv.x - dragState.lastUv.x;
        const dv = hit.uv.y - dragState.lastUv.y;
        dragState.lastUv.copy(hit.uv);

        // Guard against UV seam wrap-around (e.g. cylinder seam)
        if (Math.abs(du) > 0.42 || Math.abs(dv) > 0.42) {
          return;
        }

        const vSign = activeSurface.surface.usesStandardUvFlipY ? 1 : -1;
        const cur = getActivePlacement();
        const side: 'front' | 'back' = isEditingBack() ? 'back' : 'front';
        const nextClamped = redrawDesignSurface(
          activeSurface,
          {
            ...cur,
            centerU: cur.centerU + du,
            centerV: cur.centerV + dv * vSign,
          },
          { showSafeZone: shouldShowGuideOnSide(side) },
        );
        setActivePlacement(nextClamped);
        publishPrintSpecs();
        requestRender();
        return;
      }

      const now = performance.now();
      if (now - lastHoverCheck < 35) return;
      lastHoverCheck = now;
      const hoverHit = hitActivePrintableOuterSurface(e.clientX, e.clientY);
      setHoverPrintable(Boolean(hoverHit));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      dragState = null;
      persistCurrentPlacement();
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release failure
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    sceneApiRef.current = {
      setPreset: (preset) => {
        cameraTargetGoal = PRESET_OFFSETS[activeProductType][preset].clone();
        requestRender();
      },
      setAutoRotate: (enabled) => {
        autoRotateEnabled = !isSoftwareGl && enabled;
        controls.autoRotate = autoRotateEnabled;
        requestRender();
      },
      setMoveMode: (enabled) => {
        controls.enableRotate = !enabled;
        renderer.domElement.style.touchAction = 'none';
        if (!enabled) {
          dragState = null;
          setHoverPrintable(false);
        }
        redrawActiveGuidesOnly();
      },
      setShowSafeZone: () => {
        redrawActiveGuidesOnly();
      },
      applyShirtPreset: (preset) => {
        if (!currentGroup || !currentPrintZone || currentPrintZone.kind !== 'shirt') {
          return;
        }
        activeShirtPreset = preset;
        setShirtPreset(preset);

        if (preset === 'back' && currentPrintZone.backSurface) {
          if (camera.position.z > -0.25) {
            cameraTargetGoal = SHIRT_BACK_CAMERA.clone();
          }
          // Keep existing back placement if back already has custom placement, otherwise preset default
          const activeSurface = backSurfaceData;
          if (activeSurface) {
            setArtScale(backPlacement.boxScale);
            setImageDims({
              w: activeSurface.imageWidth,
              h: activeSurface.imageHeight,
            });
          } else {
            backPlacement = { ...SHIRT_PRESET_PLACEMENTS.back };
            setArtScale(backPlacement.boxScale);
            setImageDims(null);
          }
        } else {
          if (camera.position.z < 0.25) {
            cameraTargetGoal = PRESET_OFFSETS.SHIRT.front.clone();
          }
          const presetPlacement = { ...SHIRT_PRESET_PLACEMENTS[preset] };
          frontPlacement = presetPlacement;
          setArtScale(presetPlacement.boxScale);
          if (frontSurfaceData) {
            frontPlacement = redrawDesignSurface(frontSurfaceData, presetPlacement, {
              showSafeZone: shouldShowGuideOnSide('front'),
            });
            setImageDims({
              w: frontSurfaceData.imageWidth,
              h: frontSurfaceData.imageHeight,
            });
          }
        }

        redrawActiveGuidesOnly();
        publishPrintSpecs();
        persistCurrentPlacement();
      },
      setArtScale: (nextScale) => {
        const clampedScale = THREE.MathUtils.clamp(nextScale, 0.2, 1.0);
        const cur = getActivePlacement();
        const updated = { ...cur, boxScale: clampedScale };
        const activeSurface = getActiveSurfaceData();
        const side: 'front' | 'back' = isEditingBack() ? 'back' : 'front';

        if (activeSurface) {
          const clamped = redrawDesignSurface(activeSurface, updated, {
            showSafeZone: shouldShowGuideOnSide(side),
          });
          setActivePlacement(clamped);
          publishPrintSpecs();
          persistCurrentPlacement();
          requestRender();
        } else {
          setActivePlacement(updated);
        }
      },
      resetPlacement: () => {
        if (!currentPrintZone) return;
        const side: 'front' | 'back' = isEditingBack() ? 'back' : 'front';
        const reset = defaultPlacementForZone(
          currentPrintZone.kind,
          activeShirtPreset,
        );
        setArtScale(reset.boxScale);
        const activeSurface = getActiveSurfaceData();
        if (activeSurface) {
          const clamped = redrawDesignSurface(activeSurface, reset, {
            showSafeZone: shouldShowGuideOnSide(side),
          });
          setActivePlacement(clamped);
          publishPrintSpecs();
          persistCurrentPlacement();
          requestRender();
        } else {
          setActivePlacement(reset);
        }
      },
      exportPng: () => {
        // Hide safe-zone guides temporarily for a clean studio render
        if (frontSurfaceData) {
          redrawDesignSurface(frontSurfaceData, frontPlacement, {
            showSafeZone: false,
          });
        }
        if (backSurfaceData) {
          redrawDesignSurface(backSurfaceData, backPlacement, {
            showSafeZone: false,
          });
        }
        renderer.render(scene, camera);
        try {
          const dataUrl = renderer.domElement.toDataURL('image/png');
          const safeName = (productNameRef.current || 'dracos-mockup')
            .replace(/\.[^.]+$/, '')
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .toLowerCase();
          const link = document.createElement('a');
          link.href = dataUrl;
          link.download = `${safeName}_3d_mockup.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } finally {
          redrawActiveGuidesOnly();
        }
      },
      syncScene,
    };

    const resizeObserver = new ResizeObserver((entries) => {
      if (disposed) return;
      const entry = entries[0];
      if (!entry) return;
      const nextW = Math.max(Math.round(entry.contentRect.width), 280);
      const nextH = Math.max(Math.round(entry.contentRect.height), 320);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
      requestRender();
    });
    resizeObserver.observe(container);

    syncScene({
      nextDesignKey: designKey,
      nextModelUrl: modelUrl,
      nextFrontTextureUrl: textureUrl,
      nextBackTextureUrl: resolvedBackTextureUrl,
      nextProductType: productType,
      nextBaseMode: baseMode,
      nextCustomBaseHex: customBaseHex,
      nextMugAccentHex: mugAccentHex,
      nextShirtPreset: shirtPreset,
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener(
        'webglcontextlost',
        handleContextLost,
      );
      renderer.domElement.removeEventListener(
        'webglcontextrestored',
        handleContextRestored,
      );
      controls.dispose();
      disposeCurrentModel();
      shadowPlane.geometry.dispose();
      (shadowPlane.material as THREE.Material).dispose();
      shadowTex.dispose();
      envTexture.dispose();
      renderer.dispose();
      sceneApiRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneApiRef.current?.syncScene({
      nextDesignKey: designKey,
      nextModelUrl: modelUrl,
      nextFrontTextureUrl: textureUrl,
      nextBackTextureUrl: resolvedBackTextureUrl,
      nextProductType: productType,
      nextBaseMode: baseMode,
      nextCustomBaseHex: customBaseHex,
      nextMugAccentHex: mugAccentHex,
      nextShirtPreset: shirtPreset,
    });
  }, [
    designKey,
    modelUrl,
    textureUrl,
    resolvedBackTextureUrl,
    productType,
    baseMode,
    customBaseHex,
    mugAccentHex,
    shirtPreset,
  ]);

  const handlePresetClick = (preset: CameraPreset) => {
    setActivePreset(preset);
    sceneApiRef.current?.setPreset(preset);
  };

  const handleResetView = () => {
    setActivePreset('threeQuarter');
    sceneApiRef.current?.setPreset('threeQuarter');
  };

  const handleToggleAutoRotate = () => {
    const next = !autoRotate;
    setAutoRotate(next);
    sceneApiRef.current?.setAutoRotate(next);
    // Pause Move Art when enabling Auto-Spin so they never fight
    if (next && moveMode) {
      setMoveMode(false);
      sceneApiRef.current?.setMoveMode(false);
    }
  };

  const handleToggleMoveMode = () => {
    const next = !moveMode;
    setMoveMode(next);
    sceneApiRef.current?.setMoveMode(next);
    // Fix: Pause Auto-Spin automatically when Move Art is enabled
    if (next && autoRotate) {
      setAutoRotate(false);
      sceneApiRef.current?.setAutoRotate(false);
    }
  };

  const handleToggleSafeZone = () => {
    const next = !showSafeZone;
    setShowSafeZone(next);
    showSafeZoneRef.current = next;
    sceneApiRef.current?.setShowSafeZone(next);
  };

  const handleShirtPresetClick = (preset: ShirtPlacementPreset) => {
    sceneApiRef.current?.applyShirtPreset(preset);
  };

  const handleScaleChange = (value: number) => {
    setArtScale(value);
    sceneApiRef.current?.setArtScale(value);
  };

  const handleSelectBaseMode = (mode: BaseColorMode, hex?: string) => {
    setBaseMode(mode);
    if (hex) setCustomBaseHex(hex);
    saveDesignConfig(designKey, {
      baseMode: mode,
      ...(hex ? { customBaseHex: hex } : {}),
    });
  };

  const handleSelectMugAccent = (hex: string | null) => {
    setMugAccentHex(hex);
    saveDesignConfig(designKey, { mugAccentHex: hex });
  };

  const handleCopyFrontToBack = () => {
    if (backCustomBlobRef.current) {
      URL.revokeObjectURL(backCustomBlobRef.current);
      backCustomBlobRef.current = null;
    }
    setBackCustomBlobUrl(null);
    setBackSameAsFront(true);
    saveDesignConfig(designKey, { backSameAsFront: true });
  };

  const handleClearBackArt = () => {
    if (backCustomBlobRef.current) {
      URL.revokeObjectURL(backCustomBlobRef.current);
      backCustomBlobRef.current = null;
    }
    setBackCustomBlobUrl(null);
    setBackSameAsFront(false);
    saveDesignConfig(designKey, { backSameAsFront: false });
  };

  const handleBackFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (backCustomBlobRef.current) {
      URL.revokeObjectURL(backCustomBlobRef.current);
    }
    const url = URL.createObjectURL(file);
    backCustomBlobRef.current = url;
    setBackCustomBlobUrl(url);
    setBackSameAsFront(false);
    saveDesignConfig(designKey, { backSameAsFront: false });
    e.target.value = '';
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadCustomTexture) return;
    const url = URL.createObjectURL(file);
    onUploadCustomTexture(url, file.name);
    e.target.value = '';
  };

  const isShirt = detectedZone?.kind === 'shirt';
  const isEditingBackSide = isShirt && shirtPreset === 'back';
  const activeSideHasArt = isEditingBackSide
    ? Boolean(resolvedBackTextureUrl)
    : Boolean(textureUrl);

  const activeZoneLabel =
    isEditingBackSide && detectedZone?.backSurface
      ? `${detectedZone.backSurface.displayWidthCm} × ${detectedZone.backSurface.displayHeightCm} cm back print area`
      : isShirt
        ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm front print area`
        : detectedZone?.kind === 'mug'
          ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm · ${detectedZone.printableArcDegrees}° wrap (handle excluded)`
          : detectedZone?.kind === 'pencil'
            ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm barrel print wrap`
            : detectedZone
              ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm print area`
              : null;

  const active2DArtUrl = isEditingBackSide
    ? resolvedBackTextureUrl
    : textureUrl;

  return (
    <div className="relative h-full w-full min-h-[440px] overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      {/* Dedicated WebGL Mount (touch-none while Move Art is active) */}
      <div
        ref={mountRef}
        className={`h-full w-full ${moveMode ? 'touch-none' : ''} ${
          moveMode
            ? hoverPrintable
              ? 'cursor-move'
              : 'cursor-default'
            : 'cursor-grab active:cursor-grabbing'
        }`}
        aria-label={`Interactive 3D preview for ${productName}`}
      />

      {/* Top-Left Minimal Viewport Label */}
      <div className="pointer-events-none absolute top-4 left-4 z-10 rounded-lg border border-slate-200/90 bg-white/95 px-3 py-1.5 shadow-sm">
        <div className="text-xs font-medium text-slate-900">{modelName}</div>
        <div className="text-[11px] text-slate-500 tabular-nums">
          {moveMode
            ? `Move Art active (${isEditingBackSide ? 'Back' : 'Outer'}) · Drag on print zone`
            : activeZoneLabel
              ? `${activeZoneLabel}${imageDims ? ` · Art ${imageDims.w}×${imageDims.h}px` : ''}`
              : 'Drag to rotate · Scroll to zoom'}
        </div>
      </div>

      {/* 2D Artwork Inset Toggle */}
      {show2DOverlay && active2DArtUrl && (
        <div className="absolute top-4 right-4 z-10 w-40 overflow-hidden rounded-lg border border-slate-200 bg-white p-2 shadow-md">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>{isEditingBackSide ? 'Back 2D Art' : '2D Design'}</span>
            <button
              type="button"
              onClick={() => setShow2DOverlay(false)}
              className="text-slate-400 hover:text-slate-700"
            >
              Close
            </button>
          </div>
          <div className="aspect-square w-full overflow-hidden rounded border border-slate-100 bg-slate-50">
            <img
              src={active2DArtUrl}
              alt={productName}
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          </div>
        </div>
      )}

      {/* Loading / Context Lost / Error Fallbacks */}
      {loadingModel && !renderError && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-slate-100/80">
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-sm">
            Loading 3D product mesh...
          </div>
        </div>
      )}

      {(renderError || contextLost) && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-slate-100 p-6 text-center">
          {textureUrl ? (
            <img
              src={textureUrl}
              alt={productName}
              referrerPolicy="no-referrer"
              className="h-44 w-44 rounded-lg border border-slate-200 bg-white object-contain p-2 shadow-sm"
            />
          ) : null}
          <p className="max-w-sm text-sm text-slate-700">
            {contextLost
              ? 'Graphics context was interrupted. Resetting preview...'
              : renderError}
          </p>
        </div>
      )}

      {/* Color & Two-Tone Mug Popover (no backdrop-filter over WebGL) */}
      {colorPopoverOpen && !controlsCollapsed && (
        <div className="pointer-events-auto absolute right-4 bottom-24 z-20 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">
              {detectedZone?.kind === 'mug'
                ? 'Mug & Handle Colors'
                : detectedZone?.kind === 'shirt'
                  ? 'Garment Color'
                  : 'Base Color'}
            </span>
            <button
              type="button"
              onClick={() => setColorPopoverOpen(false)}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
            >
              Done
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-slate-500">
                Base Finish
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectBaseMode('auto')}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                    baseMode === 'auto'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Auto
                </button>
                {BASE_SWATCHES.map((swatch) => {
                  const selected =
                    (swatch.hex === '#ffffff' && baseMode === 'white') ||
                    (swatch.hex === '#14171c' && baseMode === 'black') ||
                    (baseMode === 'custom' &&
                      customBaseHex.toLowerCase() === swatch.hex.toLowerCase());
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      title={swatch.label}
                      aria-label={swatch.label}
                      onClick={() => {
                        if (swatch.hex === '#ffffff') {
                          handleSelectBaseMode('white');
                        } else if (swatch.hex === '#14171c') {
                          handleSelectBaseMode('black');
                        } else {
                          handleSelectBaseMode('custom', swatch.hex);
                        }
                      }}
                      style={{ backgroundColor: swatch.hex }}
                      className={`h-6 w-6 rounded-md border transition-transform ${
                        selected
                          ? 'scale-110 border-blue-600 ring-2 ring-blue-600/30'
                          : 'border-slate-300 hover:scale-105'
                      }`}
                    />
                  );
                })}
                <label
                  title="Custom hex base color"
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <input
                    type="color"
                    value={baseMode === 'black' ? '#14171c' : customBaseHex}
                    onChange={(e) =>
                      handleSelectBaseMode('custom', e.target.value)
                    }
                    className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>Pick</span>
                </label>
              </div>
            </div>

            {detectedZone?.kind === 'mug' && detectedZone.hasAccentZone && (
              <div className="border-t border-slate-100 pt-2.5">
                <div className="mb-1.5 text-[11px] font-medium text-slate-500">
                  Handle &amp; Inside Glaze
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {MUG_ACCENT_SWATCHES.map((swatch) => {
                    const selected =
                      swatch.hex === null
                        ? mugAccentHex === null
                        : mugAccentHex?.toLowerCase() ===
                          swatch.hex.toLowerCase();
                    if (swatch.hex === null) {
                      return (
                        <button
                          key="match"
                          type="button"
                          onClick={() => handleSelectMugAccent(null)}
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                            selected
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Match
                        </button>
                      );
                    }
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        title={swatch.label}
                        aria-label={`Handle & inside ${swatch.label}`}
                        onClick={() => handleSelectMugAccent(swatch.hex)}
                        style={{ backgroundColor: swatch.hex }}
                        className={`h-6 w-6 rounded-md border transition-transform ${
                          selected
                            ? 'scale-110 border-blue-600 ring-2 ring-blue-600/30'
                            : 'border-slate-300 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                  <label
                    title="Custom handle & inside color"
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <input
                      type="color"
                      value={mugAccentHex ?? '#dc2626'}
                      onChange={(e) => handleSelectMugAccent(e.target.value)}
                      className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span>Pick</span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center px-4">
        <button
          type="button"
          onClick={() => setControlsCollapsed((v) => !v)}
          className="pointer-events-auto mb-1.5 inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-sm hover:text-slate-900"
        >
          {controlsCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Show Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        {!controlsCollapsed && (
          <div className="pointer-events-auto flex max-w-full flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-md">
            {(isShirt || moveMode) && (
              <div className="flex flex-wrap items-center justify-center gap-2 border-b border-slate-100 pb-2">
                {isShirt && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                      {SHIRT_PRESET_LABELS.map(([presetKey, label]) => (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => handleShirtPresetClick(presetKey)}
                          className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            shirtPreset === presetKey
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {isEditingBackSide && (
                      <div className="flex items-center gap-1">
                        {textureUrl && (
                          <button
                            type="button"
                            onClick={handleCopyFrontToBack}
                            className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium ${
                              backSameAsFront && !backCustomBlobUrl
                                ? 'border-blue-600 bg-blue-50 text-blue-700'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Copy className="h-3 w-3" />
                            <span>Same as Front</span>
                          </button>
                        )}
                        <input
                          ref={backFileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleBackFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => backFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Upload className="h-3 w-3" />
                          <span>Back PNG</span>
                        </button>
                        {resolvedBackTextureUrl && (
                          <button
                            type="button"
                            onClick={handleClearBackArt}
                            title="Clear back print"
                            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Clear</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {moveMode && activeSideHasArt && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50/70 px-2.5 py-1">
                    <label
                      htmlFor="art-scale-slider"
                      className="text-[11px] font-medium text-slate-700"
                    >
                      Size
                    </label>
                    <input
                      id="art-scale-slider"
                      type="range"
                      min={0.22}
                      max={1.0}
                      step={0.02}
                      value={artScale}
                      onChange={(e) => handleScaleChange(Number(e.target.value))}
                      className="h-1.5 w-24 cursor-pointer accent-blue-700"
                    />
                    <span className="w-8 text-right font-mono text-[11px] text-slate-600 tabular-nums">
                      {Math.round(artScale * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleSafeZone}
                      aria-pressed={showSafeZone}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                        showSafeZone
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Grid className="h-3 w-3" />
                      <span>Guides</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => sceneApiRef.current?.resetPlacement()}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Center
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    ['threeQuarter', '3/4'],
                    ['front', 'Front'],
                    ['side', 'Side'],
                    ['top', 'Top'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handlePresetClick(key)}
                    className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      activePreset === key
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="h-5 w-px bg-slate-200" aria-hidden="true" />

              <button
                type="button"
                onClick={handleResetView}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>

              <button
                type="button"
                onClick={handleToggleAutoRotate}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  autoRotate
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>Spin</span>
              </button>

              {activeSideHasArt && (
                <button
                  type="button"
                  onClick={handleToggleMoveMode}
                  aria-pressed={moveMode}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    moveMode
                      ? 'border-blue-700 bg-blue-700 text-white shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Move className="h-3.5 w-3.5" />
                  <span>Move Art</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setColorPopoverOpen((v) => !v)}
                aria-expanded={colorPopoverOpen}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  colorPopoverOpen || baseMode === 'custom' || mugAccentHex !== null
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Palette className="h-3.5 w-3.5" />
                <span>Colors</span>
              </button>

              {active2DArtUrl && (
                <button
                  type="button"
                  onClick={() => setShow2DOverlay((v) => !v)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    show2DOverlay
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>2D Art</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => sceneApiRef.current?.exportPng()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Export PNG</span>
              </button>

              {onUploadCustomTexture && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLocalFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Test PNG</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
