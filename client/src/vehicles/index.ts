/** Vehicle models: everything other code should import comes from here. */
export * from './dims';
export type { VehicleView, WheelState, LightState, LightInput, DamageState, LightHint, Vec3Like, QuatLike } from './view';
export { onVehicleMaterial, LAMP_MAX } from './view';
export { CarView, Taxi, Car } from './Taxi';
export type { CarStyle } from './Taxi';
export { Motorcycle } from './Motorcycle';
export { Helicopter } from './Helicopter';
export { createVehicle } from './factory';
export { VehicleDebug, telemetryFromView, WHEEL_STRIDE } from './VehicleDebug';
export type { VehicleTelemetry } from './VehicleDebug';
export { PlacementGhost, deployProgress, DEPLOY_CLEARANCE, DEPLOY_SECONDS } from './Deploy';
