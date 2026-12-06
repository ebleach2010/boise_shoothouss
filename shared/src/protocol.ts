/** Wire protocol. JSON over WebSocket. The server validates every field of every client message. */
export const F = { alive: 1, flash: 2, rampage: 4, cover: 8, protected: 16, connected: 32, reloading: 64, bot: 128, peek: 256 } as const;
export const VF = { engine: 1, lights: 2 } as const;

export type PickupKind = 'ammo' | 'health' | 'smg' | 'rifle' | 'grenade' | 'sniper' | 'rocket';
export const PICKUP_KINDS: PickupKind[] = ['ammo', 'health', 'smg', 'rifle', 'grenade', 'sniper', 'rocket'];

export interface LobbyPlayer { id: number; name: string; color: number; ready: boolean; connected: boolean; bot: boolean }
export interface LobbyState { code: string; host: number; phase: 'lobby' | 'match' | 'ended'; players: LobbyPlayer[]; allowBots: boolean }

export interface PSnap {
  i: number; x: number; z: number; yw: number; pt: number; h: number; hp: number; mh: number;
  k: number; lk: number; d: number; f: number; w: number; vh: number; sq: number;
  mg: number; rs: number; gr: number; hk: number; inv: number; cv?: [number, number, number]; rl: number;
}
export interface VSnap { i: number; x: number; z: number; yw: number; sp: number; f: number; dr: number }
export type PrSnap = [id: number, kind: number, x: number, y: number, z: number];
export interface Snapshot { t: 'snap'; time: number; p: PSnap[]; v: VSnap[]; pr: PrSnap[] }

export interface MatchInit {
  t: 'start'; you: number; time: number; startedAt: number; winHeight: number; tallest: number; tallestName: string;
  players: LobbyPlayer[]; pickups: [id: number, kind: number, x: number, z: number, avail: number][];
  destroyed: [id: number, seed: number][];
}

export type GameEvent =
  | { k: 'shot'; i: number; w: number; o: number[]; e: number[]; hit: number }
  | { k: 'melee'; i: number; hit: number }
  | { k: 'dmg'; i: number; by: number; a: number; hp: number }
  | { k: 'kill'; v: number; by: number; w: number; h: number; streak: number }
  | { k: 'spawn'; i: number; x: number; z: number }
  | { k: 'boom'; x: number; y: number; z: number; r: number; by: number }
  | { k: 'destroy'; b: number; seed: number; by: number }
  | { k: 'pk'; id: number; by: number }
  | { k: 'pkr'; id: number }
  | { k: 'win'; i: number; h: number; kills: number; dur: number; mult: number }
  | { k: 'snd'; s: 'reload' | 'engine' | 'door' | 'heal' | 'empty' | 'throw' | 'lights'; i: number }
  | { k: 'eject'; i: number };

export type ServerMsg =
  | { t: 'joined'; code: string; you: number; token: string }
  | { t: 'lobby'; state: LobbyState }
  | { t: 'err'; code: string; msg: string }
  | MatchInit | Snapshot
  | { t: 'ev'; e: GameEvent }
  | { t: 'pong'; c: number; s: number };

export type Action = 'reload' | 'flash' | 'enter' | 'exit' | 'engine' | 'lights' | 'pickup' | 'heal' | 'weapon';
export type ClientMsg =
  | { t: 'create'; name: string } | { t: 'join'; code: string; name: string } | { t: 'rejoin'; code: string; token: string }
  | { t: 'ready'; v: boolean } | { t: 'color'; c: number } | { t: 'start' } | { t: 'bot'; add: boolean } | { t: 'leave' }
  | { t: 'again' } | { t: 'lobby' }
  | { t: 'in'; s: number; mx: number; my: number; yw: number; pt: number; b: number; th: number; st: number }
  | { t: 'fire'; d: number[] }
  | { t: 'act'; a: Action; v?: number }
  | { t: 'ping'; c: number }
  | { t: 'dbg'; c: 'tp' | 'grow' | 'give' | 'hp'; a?: number; b?: number }; // only honoured when the server runs with DEBUG_HOOKS=1

/** input button bits */
export const B = { sneak: 1, cover: 2, rampage: 4, brake: 8 } as const;
