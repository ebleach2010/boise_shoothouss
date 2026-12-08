/**
 * The systems every match runs: the one place where a system is wired into the game. Match's constructor creates one
 * instance of each per match (a system keeps its state in itself) and the registry runs their hooks in SYSTEMS order,
 * whatever the order of this table. A build adds its line here in the commit that switches it on; until then its
 * system reaches a match only through MatchOpts.systems (tests, scenes).
 */
import type { MatchSystem, SystemId } from '../system';
import { bots } from './bots';
import { channel } from './channel';
import { bag } from './bag';
import { weapons } from './weapons';
import { seats } from './seats';
import { projectiles } from './projectiles';
import { pickups } from './pickups';
import { rampage } from './rampage';
import { scenes } from './scenes';
import { movement } from './movement';
import { knockdown } from './knockdown';
import { vehicles } from './vehicles';
import { deploy } from './deploy';
import { light } from './light';

export const BUILTIN: Partial<Record<SystemId, () => MatchSystem>> = { bots, channel, bag, weapons, seats, projectiles, pickups, rampage, scenes, movement, knockdown, vehicles, deploy, light }; // movement + knockdown: Build 2's switch-on (CONFIG.features.move2); vehicles + deploy: Build 3's (CONFIG.features.chassis); light: Build 1's (CONFIG.features.lighting)
export const BUILTIN_IDS = Object.keys(BUILTIN) as SystemId[];
