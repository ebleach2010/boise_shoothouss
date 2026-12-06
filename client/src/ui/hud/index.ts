/**
 * HUD kit for Builds 2-8. Import the stylesheet once (`import './hud/hud.css'`), mount <HudLayer> inside .hud and put
 * components in their zones. See layout.tsx for the zones and client/hud.html for every component in every state.
 */
export { HudLayer, Zone, type ZoneAt, type LayerProps, type ZoneProps } from './layout';
export { Icon, Key, ICON_NAMES, hk, probe, clock, type IconName } from './kit';
export { StaminaBar, HealthBar, HealthCluster, WoundStrip, ChannelBar, StatusTray, StatusChip, type StaminaProps, type HealthProps, type WoundProps, type ChannelProps, type StatusEffect, type StatusKind, type StatusTrayProps } from './vitals';
export { MoneyCounter, ItemHotbar, PickupToasts, CrateCard, ShopMenu, type MoneyProps, type HotbarSlot, type HotbarProps, type Toast, type Rarity, type CrateProps, type ShopItem, type ShopProps } from './inventory';
export { VehicleHud, DeployPrompt, HeliHud, Horizon, GunnerReticle, SeatBadge, type VehicleProps, type DeployProps, type HeliProps, type HorizonProps, type GunnerProps, type SeatProps } from './vehicle';
export { KillReplay, DisarmNotice, type ReplayProps, type DisarmProps } from './combat';
export { Telemetry, FrameGraph, fgColumns, type TelemetryRow, type TelemetryProps, type FrameGraphProps } from './debug';
export { PresetPicker, type Preset, type PresetProps } from './settings';
