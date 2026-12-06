/**
 * Shared lighting and exposure model (D7). Live and tested: lightFalloff, luminance, heightFade, seeThreshold,
 * quantIllum, exposureTicks. Contract only (throw 'not implemented: <name>' until Build 1): generateStaticLights,
 * collectDynamicLights, LightField, and every function that casts rays.
 */
export * from './lights';
export * from './field';
export * from './illum';
