export type Quality = 'low' | 'medium' | 'high';
export interface Settings { quality: Quality; master: number; sfx: number; engine: number; ambience: number; sensitivity: number; invertY: boolean; showStats: boolean; name: string }
const KEY = 'dr.settings.v1';
const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
const defaults: Settings = { quality: isTouch ? 'medium' : 'high', master: 0.8, sfx: 1, engine: 0.9, ambience: 0.5, sensitivity: 1, invertY: false, showStats: false, name: '' };
export const settings: Settings = { ...defaults, ...safeLoad() };
function safeLoad(): Partial<Settings> { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } }
const subs = new Set<() => void>();
export function setSettings(patch: Partial<Settings>) { Object.assign(settings, patch); try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ } subs.forEach((f) => f()); }
export const onSettings = (f: () => void) => { subs.add(f); return () => subs.delete(f); };

/** Graphics presets. Light counts are fixed per preset so shaders never recompile mid-match. */
export const QUALITY: Record<Quality, { pixelRatio: number; spotLights: number; viewScale: number; interiors: number; particles: number; antialias: boolean; detailRange: number }> = {
  low: { pixelRatio: 1, spotLights: 2, viewScale: 0.7, interiors: 2, particles: 0.4, antialias: false, detailRange: 90 },
  medium: { pixelRatio: 1.5, spotLights: 4, viewScale: 1, interiors: 3, particles: 0.7, antialias: false, detailRange: 140 },
  high: { pixelRatio: 2, spotLights: 8, viewScale: 1.4, interiors: 5, particles: 1, antialias: true, detailRange: 220 },
};
export const IS_TOUCH = isTouch;
