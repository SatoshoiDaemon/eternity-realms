import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSemanticPalette } from './palette';
import { generateScene } from './scene-generator';
import { SceneViewport } from './SceneViewport';
import { resolveSceneSurfaces, startSceneRenderer } from './scene-surfaces';

type Tick = (ticker: { deltaMS: number }) => void;
const pixi = vi.hoisted(() => ({
  applications: [] as Array<{
    init: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    render: ReturnType<typeof vi.fn>;
    renderer?: { type: number; resize: ReturnType<typeof vi.fn> };
    tick?: Tick;
    graphics?: {
      clear: ReturnType<typeof vi.fn>;
      rect: ReturnType<typeof vi.fn>;
      fill: ReturnType<typeof vi.fn>;
    };
  }>,
  textures: [] as Array<{ source: { update: ReturnType<typeof vi.fn> } }>,
  failInit: false,
  delayInit: false,
  rendererType: 1,
  releaseInit: null as (() => void) | null,
}));

vi.mock('pixi.js', () => {
  class TestApplication {
    canvas = document.createElement('canvas');
    init = vi.fn(async () => {
      if (pixi.delayInit)
        await new Promise<void>((resolve) => {
          pixi.releaseInit = resolve;
        });
      if (pixi.failInit) throw new Error('WebGL indisponível');
    });
    destroy = vi.fn();
    start = vi.fn();
    stop = vi.fn();
    render = vi.fn();
    renderer = { type: pixi.rendererType, resize: vi.fn() };
    stage = { addChild: vi.fn() };
    tick?: Tick;
    ticker = {
      add: vi.fn((callback: Tick) => {
        this.tick = callback;
      }),
    };
    constructor() {
      pixi.applications.push(this);
    }
  }
  class TestGraphics {
    clear = vi.fn();
    rect = vi.fn(() => this);
    fill = vi.fn();
    constructor() {
      pixi.applications.at(-1)!.graphics = this;
    }
  }
  class TestSprite {
    width = 0;
    height = 0;
    constructor(public texture: unknown) {
      void texture;
    }
  }
  return {
    Application: TestApplication,
    Graphics: TestGraphics,
    RendererType: { WEBGL: 1 },
    Sprite: TestSprite,
    Texture: {
      from: vi.fn(() => {
        const texture = { source: { update: vi.fn() } };
        pixi.textures.push(texture);
        return texture;
      }),
    },
  };
});

function canvasContext() {
  const drawing = { fillRect: vi.fn(), drawImage: vi.fn() };
  const context = {
    imageSmoothingEnabled: true,
    fillStyle: '',
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    ...drawing,
    arc: vi.fn(),
    clearRect: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  } as unknown as CanvasRenderingContext2D;
  return { context, ...drawing };
}

const palette = createSemanticPalette('dark');
const scene = generateScene({ seed: 'viewport-run', biome: 'frontier', timeOfDay: 'daylight' });
scene.particles = scene.particles.map((particle, index) => ({
  ...particle,
  kind:
    index === 0
      ? ('ember' as const)
      : index === 1
        ? ('snow' as const)
        : index === 2
          ? ('leaf' as const)
          : ('water-glint' as const),
}));

function props(overrides: Partial<React.ComponentProps<typeof SceneViewport>> = {}) {
  return {
    scene,
    palette,
    effectsIntensity: 80,
    motion: 'full' as const,
    onMetrics: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pixi.applications.length = 0;
  pixi.textures.length = 0;
  pixi.failInit = false;
  pixi.delayInit = false;
  pixi.rendererType = 1;
  pixi.releaseInit = null;
});

describe('hybrid Canvas and Pixi scene viewport', () => {
  it('only starts a renderer when both scene surfaces are mounted', () => {
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    expect(resolveSceneSurfaces(null, canvas)).toBeNull();
    expect(resolveSceneSurfaces(host, null)).toBeNull();
    expect(resolveSceneSurfaces(host, canvas)).toEqual({ host, canvas });
    const setup = vi.fn();
    expect(startSceneRenderer(null, canvas, setup)).toBeUndefined();
    expect(setup).not.toHaveBeenCalled();
    const cleanup = vi.fn();
    expect(startSceneRenderer(host, canvas, setup.mockReturnValue(cleanup))).toBe(cleanup);
    expect(setup).toHaveBeenCalledWith(host, canvas);
  });

  it('renders with Pixi, measures frame metrics and honors full, reduced and disabled motion', async () => {
    let now = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => canvasContext().context as never,
    );
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn(() => 1),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    const onMetrics = vi.fn();
    const view = render(<SceneViewport {...props({ onMetrics })} />);
    await waitFor(() => expect(pixi.applications[0]?.tick).toBeTypeOf('function'));
    const application = pixi.applications[0]!;
    const graphics = application.graphics!;
    expect(application.init).toHaveBeenCalledWith(
      expect.objectContaining({ preference: ['webgl'], antialias: false }),
    );
    expect(view.container.querySelector('.scene-pixi-canvas')).toHaveAttribute(
      'aria-label',
      'Paisagem procedural animada',
    );
    expect(view.container.querySelector('canvas.scene-canvas')).toHaveProperty('hidden', true);

    act(() => application.tick!({ deltaMS: 16 }));
    expect(onMetrics).not.toHaveBeenCalled();
    graphics.rect.mockClear();
    now += 1_200;
    act(() => application.tick!({ deltaMS: 16 }));
    expect(graphics.rect).toHaveBeenCalledTimes(scene.particles.length);
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backend: 'pixi-webgl',
        fps: expect.any(Number),
        particleCount: scene.particles.length,
      }),
    );

    const originalWidth = scene.width;
    const resizedScene = { ...scene, width: originalWidth + 16 };
    view.rerender(<SceneViewport {...props({ onMetrics, scene: resizedScene })} />);
    expect(application.renderer!.resize).toHaveBeenCalledWith(originalWidth + 16, scene.height);
    expect(pixi.textures[0]?.source.update).toHaveBeenCalled();
    expect(pixi.applications).toHaveLength(1);

    graphics.rect.mockClear();
    view.rerender(<SceneViewport {...props({ onMetrics, motion: 'reduced' })} />);
    now += 1_200;
    act(() => application.tick!({ deltaMS: 18 }));
    expect(graphics.rect).toHaveBeenCalledTimes(Math.ceil(scene.particles.length / 3));
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ particleCount: Math.ceil(scene.particles.length / 3) }),
    );

    graphics.rect.mockClear();
    view.rerender(<SceneViewport {...props({ onMetrics, motion: 'off' })} />);
    expect(application.stop).toHaveBeenCalled();
    expect(application.render).toHaveBeenCalled();
    now += 1_200;
    act(() => application.tick!({ deltaMS: 17 }));
    expect(graphics.rect).not.toHaveBeenCalled();
    expect(onMetrics).toHaveBeenLastCalledWith(expect.objectContaining({ particleCount: 0 }));
    view.unmount();
    expect(application.destroy).toHaveBeenCalledOnce();
    act(() => application.tick!({ deltaMS: 17 }));
    expect(graphics.rect).not.toHaveBeenCalled();
  });

  it('keeps the complete canvas renderer visible and reports its backend when WebGL initialization fails', async () => {
    let now = 200;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const drawing = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => drawing.context as never,
    );
    const frames: FrameRequestCallback[] = [];
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    pixi.failInit = true;
    const onMetrics = vi.fn();
    const view = render(<SceneViewport {...props({ onMetrics, motion: 'reduced' })} />);
    await waitFor(() => expect(pixi.applications[0]?.init).toHaveBeenCalledOnce());
    await waitFor(() => expect(pixi.applications[0]?.destroy).not.toHaveBeenCalled());
    const fallback = view.container.querySelector('canvas.scene-canvas')!;
    expect(fallback).toHaveProperty('hidden', false);
    act(() => frames[0]?.(now));
    expect(onMetrics).not.toHaveBeenCalled();
    now += 1_200;
    act(() => frames.at(-1)?.(now));
    expect(drawing.drawImage).toHaveBeenCalled();
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({
        backend: 'canvas-2d',
        particleCount: Math.ceil(scene.particles.length / 3),
      }),
    );
    view.rerender(<SceneViewport {...props({ onMetrics, motion: 'full' })} />);
    now += 1_200;
    const staleFrame = frames.at(-1)!;
    act(() => staleFrame(now));
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ backend: 'canvas-2d', particleCount: scene.particles.length }),
    );
    view.unmount();
    const drawsBeforeStaleFrame = drawing.drawImage.mock.calls.length;
    act(() => staleFrame(now + 1_200));
    expect(drawing.drawImage).toHaveBeenCalledTimes(drawsBeforeStaleFrame);
  });

  it('rejects a non-WebGL Pixi renderer and keeps the Canvas 2D fallback active', async () => {
    let now = 200;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const drawing = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => drawing.context as never,
    );
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn(() => 1),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    pixi.rendererType = 4;
    const onMetrics = vi.fn();
    const view = render(<SceneViewport {...props({ onMetrics })} />);

    await waitFor(() => expect(pixi.applications[0]?.destroy).toHaveBeenCalledOnce());
    expect(view.container.querySelector('canvas.scene-canvas')).toHaveProperty('hidden', false);
    expect(view.container.querySelector('.scene-pixi-canvas')).not.toBeInTheDocument();
    now += 1_200;
    act(() => {
      const frame = window.requestAnimationFrame as unknown as ReturnType<typeof vi.fn>;
      const callback = frame.mock.calls.at(-1)?.[0] as FrameRequestCallback | undefined;
      callback?.(now);
    });
    expect(drawing.drawImage).toHaveBeenCalled();
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ backend: 'canvas-2d', particleCount: scene.particles.length }),
    );
  });

  it('cancels a Pixi import before construction and destroys an application whose initialization finishes after unmount', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => canvasContext().context as never,
    );
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn(() => 1),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    const beforeImport = render(<SceneViewport {...props()} />);
    beforeImport.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pixi.applications).toHaveLength(0);

    pixi.delayInit = true;
    const duringInit = render(<SceneViewport {...props()} />);
    await waitFor(() => expect(pixi.applications[0]?.init).toHaveBeenCalledOnce());
    const app = pixi.applications[0]!;
    duringInit.unmount();
    pixi.releaseInit?.();
    await waitFor(() => expect(app.destroy).toHaveBeenCalledOnce());
  });

  it('handles missing Canvas 2D and keeps the scene shell available with motion disabled', async () => {
    const drawing = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValueOnce(null as never)
      .mockReturnValue(drawing.context as never);
    const frames: FrameRequestCallback[] = [];
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    pixi.failInit = true;
    const onMetrics = vi.fn();
    const view = render(<SceneViewport {...props({ onMetrics, motion: 'off' })} />);
    await waitFor(() => expect(pixi.applications[0]?.init).toHaveBeenCalledOnce());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const fallback = view.container.querySelector('canvas.scene-canvas')!;
    expect(fallback).toHaveProperty('hidden', false);
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ backend: 'canvas-2d', particleCount: 0 }),
    );
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    view.unmount();
  });

  it('pauses Canvas fallback work when the player disables motion', async () => {
    const drawing = canvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => drawing.context as never,
    );
    const frames: FrameRequestCallback[] = [];
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    });
    Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: vi.fn() });
    pixi.failInit = true;
    const onMetrics = vi.fn();
    const view = render(<SceneViewport {...props({ onMetrics, motion: 'off' })} />);
    await waitFor(() => expect(pixi.applications[0]?.init).toHaveBeenCalledOnce());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const fillCount = drawing.fillRect.mock.calls.length;
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();
    expect(drawing.fillRect).toHaveBeenCalledTimes(fillCount);
    expect(onMetrics).toHaveBeenLastCalledWith(
      expect.objectContaining({ backend: 'canvas-2d', particleCount: 0 }),
    );
    view.unmount();
  });
});
