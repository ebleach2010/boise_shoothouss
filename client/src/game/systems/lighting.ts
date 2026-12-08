/**
 * Build 1: the lighting system (id 'lighting', first in CLIENT_SYSTEMS). Everything it does lives in
 * client/src/lighting/ (system.ts is the entry); its presets are client/src/config/lighting.ts.
 *
 * THE SWITCH: with CONFIG.features.lighting false this file exports null, main.tsx finds no system here, and the game
 * runs exactly the v1 renderer: nothing is constructed, no material is patched, no hook runs.
 */
import { CONFIG } from '@dr/shared';
import { Lighting } from '../../lighting/system';

export const lighting: Lighting | null = CONFIG.features.lighting ? new Lighting() : null;
