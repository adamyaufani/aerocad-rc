import type { BuildStyle, PlaneType } from '../core/types';
import { MODEL_STATUS, type ModelStatus } from './presets';

/**
 * Release status of each build style (material) in the picker, as MODEL_STATUS for models: 'ready' is
 * offered, 'soon' shows greyed out with a "Segera" label. Saved designs in any style still open.
 */
export const STYLE_STATUS: Record<BuildStyle, Exclude<ModelStatus, 'hidden'>> = {
  builtup: 'ready',
  hybrid: 'ready',
};

const PREVIEW_KEY = 'aerocad.preview';

/**
 * Owner preview mode: 'soon' models and styles become selectable (still labelled "Segera") so they can
 * be worked on before release. Turned on with ?preview=1 in the URL and off with ?preview=0; remembered
 * in this browser (localStorage).
 */
export function isPreviewMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const q = new URLSearchParams(window.location.search).get('preview');
    if (q === '1') window.localStorage.setItem(PREVIEW_KEY, '1');
    if (q === '0') window.localStorage.removeItem(PREVIEW_KEY);
    return window.localStorage.getItem(PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

export const isModelSelectable = (type: PlaneType, preview = isPreviewMode()) =>
  MODEL_STATUS[type] === 'ready' || (preview && MODEL_STATUS[type] === 'soon');

export const isStyleSelectable = (style: BuildStyle, preview = isPreviewMode()) => STYLE_STATUS[style] === 'ready' || preview;
