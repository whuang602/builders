import * as THREE from 'three';
import { sfx } from './client/audioSynth.ts';
import { BuildController } from './client/buildController.ts';
import { CameraRig } from './client/cameraRig.ts';
import { createInitialToolState, terrainHeightAt } from './client/clientTypes.ts';
import { FactoryMeshes } from './client/factoryMeshes.ts';
import { NetClient } from './client/netClient.ts';
import { HudController } from './client/ui/hud.ts';
import { TacticalMinimap } from './client/ui/minimap.ts';
import { WorldRenderer } from './client/worldRenderer.ts';
import { ZiplineAndCombatVfx } from './client/ziplineVfx.ts';

function resolveRoomAndPlayer(): { roomCode: string; playerName: string } {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = (params.get('room') ?? 'ALPHA')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  const roomCode = rawRoom.length >= 2 ? rawRoom : 'ALPHA';

  if (!params.get('room')) {
    try {
      params.set('room', roomCode);
      const nextUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history restrictions in sandboxed preview iframes
    }
  }

  let savedName: string | null = null;
  try {
    savedName = window.localStorage.getItem('anchorworks_name');
  } catch {
    // Ignore storage restrictions in cross-origin preview iframes
  }

  const paramName = params.get('name')?.trim().slice(0, 16);
  const playerName =
    paramName ||
    savedName ||
    `Pioneer-${Math.floor(10 + Math.random() * 89)}`;

  try {
    window.localStorage.setItem('anchorworks_name', playerName);
  } catch {
    // Ignore storage restrictions in cross-origin preview iframes
  }

  return { roomCode, playerName };
}

function createSafeRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return new THREE.WebGLRenderer({ canvas });
  }
}

function bootstrap(): void {
  const canvas = document.getElementById('viewport-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Missing #viewport-canvas');

  const { roomCode, playerName } = resolveRoomAndPlayer();
  const net = new NetClient(roomCode, playerName);
  const tools = createInitialToolState();

  // Three.js Renderer & Scene
  const renderer = createSafeRenderer(canvas);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d1117);
  scene.fog = new THREE.FogExp2(0x0d1117, 0.0068);

  // Industrial Sci-Fi Three-Point Lighting
  const hemiLight = new THREE.HemisphereLight(0xb8d4f0, 0x1e2530, 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.55);
  sunLight.position.set(42, 74, 38);
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
  rimLight.position.set(-38, 45, -36);
  scene.add(rimLight);

  const cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
  cameraRig.focusOn(48, 0, 68);

  const worldRenderer = new WorldRenderer();
  worldRenderer.buildStaticTerrain(net.state);
  scene.add(worldRenderer.group);

  const factoryMeshes = new FactoryMeshes();
  scene.add(factoryMeshes.group);

  const ziplineVfx = new ZiplineAndCombatVfx();
  scene.add(ziplineVfx.group);

  const toggleCameraMode = (): void => {
    tools.cameraMode = tools.cameraMode === 'pioneer' ? 'architect' : 'pioneer';
    cameraRig.setMode(tools.cameraMode);
  };

  const hud = new HudController(net, tools, toggleCameraMode);

  const minimap = new TacticalMinimap((wx, wz) => {
    tools.cameraMode = 'architect';
    cameraRig.setMode('architect');
    cameraRig.focusOn(wx, terrainHeightAt(net.state, wx, wz), wz);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      const me = net.state.players[net.playerId];
      if (me) {
        tools.cameraMode = 'pioneer';
        cameraRig.setMode('pioneer');
        cameraRig.focusOn(me.x, terrainHeightAt(net.state, me.x, me.z), me.z);
      }
    }
  });

  const buildController = new BuildController(
    canvas,
    net,
    cameraRig,
    tools,
    (msg) => hud.pushMilestoneToast(msg)
  );

  // Wire Simulation Events -> 3D VFX + WebAudio + Milestone Toasts
  let lastWeldSfxAt = 0;
  let lastLaserSfxAt = 0;
  net.onSimEvents((events) => {
    ziplineVfx.pushSimEvents(events, net.state);
    const now = performance.now();
    for (const ev of events) {
      if (ev.kind === 'milestone') {
        sfx.playMilestone();
        if (ev.text) hud.pushMilestoneToast(ev.text);
      } else if (ev.kind === 'wave_start') {
        sfx.playWaveAlert();
        if (ev.text) hud.pushMilestoneToast(ev.text);
      } else if (ev.kind === 'weld' && now - lastWeldSfxAt > 90) {
        lastWeldSfxAt = now;
        sfx.playWeldComplete();
      } else if ((ev.kind === 'laser' || ev.kind === 'turret_bolt') && now - lastLaserSfxAt > 110) {
        lastLaserSfxAt = now;
        sfx.playLaser();
      }
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    cameraRig.resize(w / h);
  });

  // Expose lightweight debug handle for automated inspection & playtesting
  (window as unknown as Record<string, unknown>).__ANCHORWORKS__ = {
    net,
    tools,
    cameraRig,
  };

  let prevTime = performance.now();
  const animate = (now: number): void => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.1, Math.max(0.001, (now - prevTime) / 1000));
    prevTime = now;
    const elapsedSec = now * 0.001;

    const { panX, panZ } = buildController.updateFrame(dt);
    if (tools.cameraMode === 'architect' && (panX !== 0 || panZ !== 0)) {
      cameraRig.panArchitect(panX, panZ, dt);
    }

    const me = net.state.players[net.playerId];
    const followX = me ? me.x : 48;
    const followZ = me ? me.z : 71.5;
    const followY = terrainHeightAt(net.state, followX, followZ);

    cameraRig.update(dt, followX, followY, followZ);
    const camFocus = cameraRig.getFocus();
    minimap.update(dt, net.state, camFocus.x, camFocus.z);

    worldRenderer.updateDynamicOverlays(net.state, tools, elapsedSec);
    factoryMeshes.update(net.state, tools.selectedBuildingId, elapsedSec, dt);
    const labels = ziplineVfx.update(net.state, net.playerId, elapsedSec, dt);
    hud.update(dt, cameraRig.camera, labels);

    renderer.render(scene, cameraRig.camera);
  };

  hud.pushMilestoneToast(
    `Connected to Sector 01 [Room ${roomCode}] — Drag belts [1], place Mining Rigs [5] & Refiners [6]!`
  );
  requestAnimationFrame(animate);
}

bootstrap();
