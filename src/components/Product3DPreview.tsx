import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Move,
  RotateCcw,
  RotateCw,
  Upload,
} from 'lucide-react';
import type { ProductType } from '../types/dracos';
import {
  GENERIC_DEFAULT_PLACEMENT,
  MUG_DEFAULT_PLACEMENT,
  prepareModelPrintArea,
  SHIRT_PRESET_PLACEMENTS,
  type DesignPlacement,
  type DetectedPrintZone,
  type PrintSurfaceInfo,
  type ShirtPlacementPreset,
} from '../lib/modelPrintArea';
import {
  createActiveDesignSurface,
  redrawDesignSurface,
  type ActiveDesignSurface,
  type BaseColorMode,
} from '../lib/textureMapper';

type CameraPreset = 'threeQuarter' | 'front' | 'side' | 'top';

interface Product3DPreviewProps {
  modelUrl: string;
  modelName: string;
  textureUrl: string | null;
  productType: ProductType;
  productName: string;
  onUploadCustomTexture?: (objectUrl: string, fileName: string) => void;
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
    threeQuarter: new THREE.Vector3(0.95, 0.35, 1.05),
    front: new THREE.Vector3(0.0, 0.2, 1.45),
    side: new THREE.Vector3(1.45, 0.2, 0.0),
    top: new THREE.Vector3(0.0, 1.55, 0.25),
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
  zone: DetectedPrintZone,
  shirtPreset: ShirtPlacementPreset,
): DesignPlacement {
  if (zone.kind === 'shirt') {
    return { ...SHIRT_PRESET_PLACEMENTS[shirtPreset] };
  }
  if (zone.kind === 'mug') {
    return { ...MUG_DEFAULT_PLACEMENT };
  }
  return { ...GENERIC_DEFAULT_PLACEMENT };
}

function getActiveSurfaceForZone(
  zone: DetectedPrintZone,
  shirtPreset: ShirtPlacementPreset,
): PrintSurfaceInfo {
  if (zone.kind === 'shirt' && shirtPreset === 'back' && zone.backSurface) {
    return zone.backSurface;
  }
  return zone.frontSurface;
}

export function Product3DPreview({
  modelUrl,
  modelName,
  textureUrl,
  productType,
  productName,
  onUploadCustomTexture,
}: Product3DPreviewProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activePreset, setActivePreset] = useState<CameraPreset>('threeQuarter');
  const [autoRotate, setAutoRotate] = useState(false);
  const [baseMode, setBaseMode] = useState<BaseColorMode>('auto');
  const [moveMode, setMoveMode] = useState(false);
  const [hoverPrintable, setHoverPrintable] = useState(false);
  const [shirtPreset, setShirtPreset] = useState<ShirtPlacementPreset>('middle');
  const [artScale, setArtScale] = useState<number>(0.96);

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

  const sceneApiRef = useRef<{
    setPreset: (preset: CameraPreset) => void;
    setAutoRotate: (enabled: boolean) => void;
    setMoveMode: (enabled: boolean) => void;
    applyShirtPreset: (preset: ShirtPlacementPreset) => void;
    setArtScale: (nextScale: number) => void;
    resetPlacement: () => void;
    loadModelAndTexture: (
      nextModelUrl: string,
      nextTextureUrl: string | null,
      nextProductType: ProductType,
      nextBaseMode: BaseColorMode,
    ) => void;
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
    let activeSurfaceData: ActiveDesignSurface | null = null;
    let loadedModelUrl = '';
    let lastTextureUrl: string | null = null;
    let lastBaseMode: BaseColorMode = baseMode;
    let activeProductType: ProductType = productType;
    let activeShirtPreset: ShirtPlacementPreset = 'middle';
    let currentPlacement: DesignPlacement = { ...MUG_DEFAULT_PLACEMENT };
    let loadSeq = 0;

    function disposeActiveTexture() {
      if (activeSurfaceData) {
        activeSurfaceData.texture.dispose();
        activeSurfaceData = null;
      }
    }

    function disposeCurrentModel() {
      disposeActiveTexture();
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

    function applyBaseColorAndTextureToGroup(
      group: THREE.Group,
      targetMesh: THREE.Mesh | null,
      tex: THREE.Texture | null,
      baseColorHex: string,
    ) {
      group.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;

        const baseMat = mesh.userData.dracosBaseMaterial as
          | THREE.MeshStandardMaterial
          | undefined;
        const printMat = mesh.userData.dracosPrintMaterial as
          | THREE.MeshStandardMaterial
          | undefined;

        if (baseMat) {
          baseMat.color.set(baseColorHex);
          baseMat.map = null;
          baseMat.needsUpdate = true;
        }
        if (printMat) {
          const isTarget = !targetMesh || mesh === targetMesh;
          printMat.map = isTarget ? tex : null;
          printMat.color.set(isTarget && tex ? '#ffffff' : baseColorHex);
          printMat.needsUpdate = true;
        }
        if (!baseMat && !printMat) {
          const mats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          for (const mat of mats) {
            if (!mat) continue;
            const std = mat as THREE.MeshStandardMaterial;
            std.map = tex;
            std.color.set(tex ? '#ffffff' : baseColorHex);
            std.envMapIntensity = 0.85;
            std.needsUpdate = true;
          }
        }
      });
    }

    async function applyDesignTexture(
      group: THREE.Group,
      zone: DetectedPrintZone,
      texUrl: string | null,
      nextBaseMode: BaseColorMode,
      nextShirtPreset: ShirtPlacementPreset,
      placementToUse: DesignPlacement,
      seq: number,
    ) {
      disposeActiveTexture();
      lastTextureUrl = texUrl;
      lastBaseMode = nextBaseMode;

      const targetSurface = getActiveSurfaceForZone(zone, nextShirtPreset);

      if (!texUrl) {
        setImageDims(null);
        applyBaseColorAndTextureToGroup(
          group,
          targetSurface.mesh,
          null,
          nextBaseMode === 'black' ? '#14171c' : '#ffffff',
        );
        requestRender();
        return;
      }

      try {
        const { surfaceData, clampedPlacement } =
          await createActiveDesignSurface(
            texUrl,
            zone.kind,
            targetSurface,
            nextBaseMode,
            placementToUse,
            renderer.capabilities.getMaxAnisotropy(),
          );
        if (disposed || seq !== loadSeq) {
          surfaceData.texture.dispose();
          return;
        }
        activeSurfaceData = surfaceData;
        currentPlacement = clampedPlacement;
        setArtScale(clampedPlacement.boxScale);
        setImageDims({
          w: surfaceData.imageWidth,
          h: surfaceData.imageHeight,
        });
        applyBaseColorAndTextureToGroup(
          group,
          targetSurface.mesh,
          surfaceData.texture,
          surfaceData.baseColorHex,
        );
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

    async function loadModelAndTexture(
      nextModelUrl: string,
      nextTextureUrl: string | null,
      nextProductType: ProductType,
      nextBaseMode: BaseColorMode,
    ) {
      const seq = ++loadSeq;
      activeProductType = nextProductType;
      setRenderError(null);

      // Reuse already-loaded GLB when only the design texture or base mode changed (mesh never resizes)
      if (currentGroup && currentPrintZone && loadedModelUrl === nextModelUrl) {
        await applyDesignTexture(
          currentGroup,
          currentPrintZone,
          nextTextureUrl,
          nextBaseMode,
          activeShirtPreset,
          currentPlacement,
          seq,
        );
        return;
      }

      setLoadingModel(true);
      try {
        const gltf = await new Promise<{ scene: THREE.Group }>(
          (resolve, reject) => {
            gltfLoader.load(nextModelUrl, resolve, undefined, reject);
          },
        );
        if (disposed || seq !== loadSeq) return;

        disposeCurrentModel();

        const root = gltf.scene;
        const zone = prepareModelPrintArea(root, nextProductType, nextModelUrl);
        currentPrintZone = zone;
        setDetectedZone(zone);

        if (zone.kind === 'shirt') {
          activeShirtPreset = 'middle';
          setShirtPreset('middle');
        }
        currentPlacement = defaultPlacementForZone(zone, activeShirtPreset);
        setArtScale(currentPlacement.boxScale);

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
        shadowPlane.position.y = scaledBox.min.y - 0.015;

        root.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = !isSoftwareGl;
        });

        currentGroup = root;
        loadedModelUrl = nextModelUrl;
        scene.add(root);

        const home = PRESET_OFFSETS[nextProductType].threeQuarter;
        camera.position.copy(home);
        controls.target.set(0, 0, 0);
        controls.update();

        await applyDesignTexture(
          root,
          zone,
          nextTextureUrl,
          nextBaseMode,
          activeShirtPreset,
          currentPlacement,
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

    // Raycasted outer-surface drag for Move Art mode (never escapes to handle/sleeves/inner wall)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let dragState: { pointerId: number; lastUv: THREE.Vector2 } | null = null;
    let lastHoverCheck = 0;

    function hitActivePrintableOuterSurface(
      clientX: number,
      clientY: number,
    ): THREE.Intersection | null {
      if (!currentGroup || !activeSurfaceData) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(currentGroup, true);
      if (hits.length === 0) return null;

      // Check closest visible hit so handle/sleeves/inner faces block dragging through them
      const firstHit = hits[0];
      const targetMesh = activeSurfaceData.surface.mesh;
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

      if (dragState && e.pointerId === dragState.pointerId && activeSurfaceData) {
        const hit = hitActivePrintableOuterSurface(e.clientX, e.clientY);
        if (!hit || !hit.uv) return;

        const du = hit.uv.x - dragState.lastUv.x;
        const dv = hit.uv.y - dragState.lastUv.y;
        dragState.lastUv.copy(hit.uv);

        // Guard against large UV discontinuities across edges
        if (Math.abs(du) > 0.45 || Math.abs(dv) > 0.45) {
          return;
        }

        const vSign = activeSurfaceData.surface.usesStandardUvFlipY ? 1 : -1;
        currentPlacement = redrawDesignSurface(activeSurfaceData, {
          ...currentPlacement,
          centerU: currentPlacement.centerU + du,
          centerV: currentPlacement.centerV + dv * vSign,
        });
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
        if (!enabled) {
          dragState = null;
          setHoverPrintable(false);
        }
        requestRender();
      },
      applyShirtPreset: (preset) => {
        if (!currentGroup || !currentPrintZone || currentPrintZone.kind !== 'shirt') {
          return;
        }
        const prevPreset = activeShirtPreset;
        activeShirtPreset = preset;
        setShirtPreset(preset);

        const nextPlacement = { ...SHIRT_PRESET_PLACEMENTS[preset] };
        currentPlacement = nextPlacement;
        setArtScale(nextPlacement.boxScale);

        const switchingSide =
          (prevPreset === 'back') !== (preset === 'back');

        if (preset === 'back' && currentPrintZone.backSurface) {
          if (camera.position.z > -0.25) {
            cameraTargetGoal = SHIRT_BACK_CAMERA.clone();
          }
        } else if (camera.position.z < 0.25) {
          cameraTargetGoal = PRESET_OFFSETS.SHIRT.front.clone();
        }

        if (switchingSide) {
          const seq = ++loadSeq;
          void applyDesignTexture(
            currentGroup,
            currentPrintZone,
            lastTextureUrl,
            lastBaseMode,
            preset,
            nextPlacement,
            seq,
          );
        } else if (activeSurfaceData) {
          currentPlacement = redrawDesignSurface(activeSurfaceData, nextPlacement);
          requestRender();
        }
      },
      setArtScale: (nextScale) => {
        currentPlacement = {
          ...currentPlacement,
          boxScale: THREE.MathUtils.clamp(nextScale, 0.2, 1.0),
        };
        if (activeSurfaceData) {
          currentPlacement = redrawDesignSurface(activeSurfaceData, currentPlacement);
          requestRender();
        }
      },
      resetPlacement: () => {
        if (!currentPrintZone) return;
        const reset = defaultPlacementForZone(currentPrintZone, activeShirtPreset);
        currentPlacement = reset;
        setArtScale(reset.boxScale);
        if (activeSurfaceData) {
          currentPlacement = redrawDesignSurface(activeSurfaceData, reset);
          requestRender();
        }
      },
      loadModelAndTexture,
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

    loadModelAndTexture(modelUrl, textureUrl, productType, baseMode);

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
    sceneApiRef.current?.loadModelAndTexture(
      modelUrl,
      textureUrl,
      productType,
      baseMode,
    );
  }, [modelUrl, textureUrl, productType, baseMode]);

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
  };

  const handleToggleMoveMode = () => {
    const next = !moveMode;
    setMoveMode(next);
    sceneApiRef.current?.setMoveMode(next);
  };

  const handleShirtPresetClick = (preset: ShirtPlacementPreset) => {
    sceneApiRef.current?.applyShirtPreset(preset);
  };

  const handleScaleChange = (value: number) => {
    setArtScale(value);
    sceneApiRef.current?.setArtScale(value);
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadCustomTexture) return;
    const url = URL.createObjectURL(file);
    onUploadCustomTexture(url, file.name);
    e.target.value = '';
  };

  const activeZoneLabel =
    detectedZone?.kind === 'shirt' && shirtPreset === 'back' && detectedZone.backSurface
      ? `${detectedZone.backSurface.displayWidthCm} × ${detectedZone.backSurface.displayHeightCm} cm back print area`
      : detectedZone?.kind === 'shirt'
        ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm front print area`
        : detectedZone?.kind === 'mug'
          ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm · ${detectedZone.printableArcDegrees}° wrap (handle excluded)`
          : detectedZone
            ? `${detectedZone.displayWidthCm} × ${detectedZone.displayHeightCm} cm print area`
            : null;

  return (
    <div className="relative h-full w-full min-h-[440px] overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      {/* Dedicated WebGL Mount */}
      <div
        ref={mountRef}
        className={`h-full w-full ${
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
            ? 'Move Art active · Drag on outer print area (scroll to zoom)'
            : activeZoneLabel
              ? `${activeZoneLabel}${imageDims ? ` · Art ${imageDims.w}×${imageDims.h}px` : ''}`
              : 'Drag to rotate · Scroll to zoom'}
        </div>
      </div>

      {/* 2D Artwork Inset Toggle */}
      {show2DOverlay && textureUrl && (
        <div className="absolute top-4 right-4 z-10 w-40 overflow-hidden rounded-lg border border-slate-200 bg-white p-2 shadow-md">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-600">
            <span>2D Design</span>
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
              src={textureUrl}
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
            {(detectedZone?.kind === 'shirt' || moveMode) && (
              <div className="flex flex-wrap items-center justify-center gap-2 border-b border-slate-100 pb-2">
                {detectedZone?.kind === 'shirt' && (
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
                )}

                {moveMode && textureUrl && (
                  <div className="flex items-center gap-2 rounded-lg bg-blue-50/70 px-2.5 py-1">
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

              {textureUrl && (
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

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    ['auto', 'Auto'],
                    ['white', 'White'],
                    ['black', 'Black'],
                  ] as const
                ).map(([modeKey, label]) => (
                  <button
                    key={modeKey}
                    type="button"
                    onClick={() => setBaseMode(modeKey)}
                    title="Base material color"
                    className={`whitespace-nowrap shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                      baseMode === modeKey
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {textureUrl && (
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
