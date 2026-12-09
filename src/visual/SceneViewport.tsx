import { useEffect, useLayoutEffect, useRef } from 'react';
import { drawParticleOverlay, drawSceneToCanvas } from './draw-scene';
import type { SemanticPalette } from './palette';
import { startSceneRenderer } from './scene-surfaces';
import type { GeneratedScene, RenderMetrics } from './types';

interface SceneViewportProps {
  scene: GeneratedScene;
  palette: SemanticPalette;
  effectsIntensity: number;
  motion: 'full' | 'reduced' | 'off';
  onMetrics: (metrics: RenderMetrics) => void;
}

export function SceneViewport({
  scene,
  palette,
  effectsIntensity,
  motion,
  onMetrics,
}: SceneViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef(scene);
  const paletteRef = useRef(palette);
  const intensityRef = useRef(effectsIntensity);
  const motionRef = useRef(motion);
  const metricsRef = useRef(onMetrics);
  const updateSceneRef = useRef<(() => void) | null>(null);
  const setMotionRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    sceneRef.current = scene;
    paletteRef.current = palette;
    intensityRef.current = effectsIntensity;
    motionRef.current = motion;
    metricsRef.current = onMetrics;
    updateSceneRef.current?.();
    setMotionRef.current?.();
  }, [effectsIntensity, motion, onMetrics, palette, scene]);

  useEffect(
    () =>
      startSceneRenderer(hostRef.current, canvasRef.current, (host, fallback) => {
        let cancelled = false;
        let animationFrame = 0;
        let app: import('pixi.js').Application | null = null;
        let pixiArt: import('pixi.js').Sprite | null = null;
        let fallbackLoopActive = false;
        const animationStart = performance.now();
        let lastMetrics = animationStart;
        let frames = 0;
        let backend: RenderMetrics['backend'] = 'canvas-2d';
        const base = document.createElement('canvas');
        const fallbackContext = fallback.getContext('2d');
        fallback.hidden = false;

        const paintBase = () => drawSceneToCanvas(base, sceneRef.current, paletteRef.current);
        const sizeFallback = () => {
          if (fallback.width !== base.width) fallback.width = base.width;
          if (fallback.height !== base.height) fallback.height = base.height;
          if (fallbackContext) fallbackContext.imageSmoothingEnabled = false;
        };
        const drawFallbackFrame = (now: number) => {
          if (!fallbackContext) return;
          sizeFallback();
          fallbackContext.clearRect(0, 0, base.width, base.height);
          fallbackContext.drawImage(base, 0, 0);
          if (motionRef.current !== 'off') {
            drawParticleOverlay(
              fallbackContext,
              sceneRef.current,
              now - animationStart,
              intensityRef.current / 100,
              motionRef.current,
            );
          }
        };
        const renderCanvasFrame = (now: number) => {
          if (cancelled || !fallbackLoopActive) return;
          try {
            drawFallbackFrame(now);
          } catch {
            // Keep the accessible canvas surface available if a platform rejects a draw operation.
          }
          frames += 1;
          if (now - lastMetrics >= 1000) {
            metricsRef.current({
              backend,
              fps: frames,
              frameTimeMs: Math.round(((now - lastMetrics) / frames) * 10) / 10,
              particleCount:
                motionRef.current === 'reduced'
                  ? Math.ceil(sceneRef.current.particles.length / 3)
                  : sceneRef.current.particles.length,
              generationTimeMs: sceneRef.current.generationTimeMs,
            });
            frames = 0;
            lastMetrics = now;
          }
          animationFrame = window.requestAnimationFrame(renderCanvasFrame);
        };
        const startFallbackLoop = () => {
          if (fallbackLoopActive || cancelled) return;
          fallbackLoopActive = true;
          animationFrame = window.requestAnimationFrame(renderCanvasFrame);
        };
        const stopFallbackLoop = () => {
          fallbackLoopActive = false;
          if (animationFrame) window.cancelAnimationFrame(animationFrame);
          animationFrame = 0;
        };
        const updateScene = () => {
          try {
            paintBase();
            sizeFallback();
            if (pixiArt && app) {
              if (
                sceneRef.current.width !== pixiArt.width ||
                sceneRef.current.height !== pixiArt.height
              ) {
                app.renderer.resize(sceneRef.current.width, sceneRef.current.height);
                pixiArt.width = sceneRef.current.width;
                pixiArt.height = sceneRef.current.height;
              }
              pixiArt.texture.source.update();
            }
            if (!app && !fallback.hidden) drawFallbackFrame(performance.now());
          } catch {
            // WebGL and Canvas keep the last valid frame if a replacement scene cannot be painted.
          }
        };
        const setMotion = () => {
          if (motionRef.current === 'off') {
            stopFallbackLoop();
            if (app) {
              app.stop();
              app.render();
            } else {
              try {
                drawFallbackFrame(performance.now());
              } catch {
                // The static scene remains available even when Canvas drawing is unsupported.
              }
            }
            metricsRef.current({
              backend,
              fps: 0,
              frameTimeMs: 0,
              particleCount: 0,
              generationTimeMs: sceneRef.current.generationTimeMs,
            });
          } else {
            if (app) app.start();
            else startFallbackLoop();
          }
        };

        try {
          paintBase();
          sizeFallback();
          drawFallbackFrame(performance.now());
        } catch {
          // WebGL or the semantic canvas label can still describe the scene without 2D support.
        }
        updateSceneRef.current = updateScene;
        setMotionRef.current = setMotion;
        if (motionRef.current !== 'off') startFallbackLoop();
        else setMotion();

        void import('pixi.js')
          .then(async ({ Application, Graphics, RendererType, Sprite, Texture }) => {
            if (cancelled) return;
            const nextApp = new Application();
            await nextApp.init({
              width: sceneRef.current.width,
              height: sceneRef.current.height,
              resolution: 1,
              autoDensity: false,
              antialias: false,
              backgroundColor: 0x242b26,
              preference: ['webgl'],
              autoStart: true,
              sharedTicker: false,
            });
            if (cancelled) {
              nextApp.destroy(
                { removeView: true },
                { children: true, texture: true, textureSource: true },
              );
              return;
            }
            if (nextApp.renderer.type !== RendererType.WEBGL) {
              nextApp.destroy(
                { removeView: true },
                { children: true, texture: true, textureSource: true },
              );
              throw new Error('PixiJS não inicializou o renderer WebGL solicitado.');
            }
            app = nextApp;
            backend = 'pixi-webgl';
            const art = new Sprite(Texture.from(base));
            pixiArt = art;
            art.width = sceneRef.current.width;
            art.height = sceneRef.current.height;
            const particles = new Graphics();
            app.stage.addChild(art, particles);
            const pixiCanvas = app.canvas;
            pixiCanvas.className = 'scene-pixi-canvas';
            pixiCanvas.setAttribute('aria-label', 'Paisagem procedural animada');
            pixiCanvas.setAttribute('role', 'img');
            host.appendChild(pixiCanvas);
            fallback.hidden = true;
            stopFallbackLoop();
            app.ticker.add((ticker) => {
              if (cancelled || !app || motionRef.current === 'off') return;
              const now = performance.now();
              particles.clear();
              const elapsed = now - animationStart;
              sceneRef.current.particles.forEach((particle, index) => {
                if (motionRef.current === 'reduced' && index % 3 !== 0) return;
                const x =
                  particle.x +
                  (motionRef.current === 'reduced'
                    ? 0
                    : Math.sin(elapsed * 0.001 + particle.phase) *
                      (particle.kind === 'leaf' ? 8 : 2));
                const y =
                  motionRef.current === 'reduced'
                    ? particle.y
                    : (particle.y + elapsed * particle.speed * 0.025) % sceneRef.current.height;
                const color =
                  particle.kind === 'ember'
                    ? 0xefaf53
                    : particle.kind === 'snow'
                      ? 0xf2efd3
                      : 0xd7eab7;
                particles
                  .rect(
                    Math.round(x),
                    Math.round(y),
                    Math.max(1, Math.round(particle.size)),
                    Math.max(1, Math.round(particle.size)),
                  )
                  .fill(color);
              });
              frames += 1;
              if (now - lastMetrics >= 1000) {
                metricsRef.current({
                  backend,
                  fps: frames,
                  frameTimeMs: Math.round(ticker.deltaMS * 10) / 10,
                  particleCount:
                    motionRef.current === 'reduced'
                      ? Math.ceil(sceneRef.current.particles.length / 3)
                      : sceneRef.current.particles.length,
                  generationTimeMs: sceneRef.current.generationTimeMs,
                });
                frames = 0;
                lastMetrics = now;
              }
            });
            setMotion();
          })
          .catch(() => {
            // WebGL is an acceleration path; the complete Canvas 2D renderer stays active as fallback.
          });

        return () => {
          cancelled = true;
          stopFallbackLoop();
          updateSceneRef.current = null;
          setMotionRef.current = null;
          if (app)
            app.destroy(
              { removeView: true },
              { children: true, texture: true, textureSource: true },
            );
          base.width = 0;
          base.height = 0;
        };
      }),
    [],
  );

  return (
    <div className="scene-viewport" ref={hostRef}>
      <canvas
        className="scene-canvas"
        ref={canvasRef}
        role="img"
        aria-label="Diorama procedural da fronteira"
      />
      <div className="scene-scanlines" aria-hidden="true" />
    </div>
  );
}
