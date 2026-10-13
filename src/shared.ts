export type Phase = "lobby" | "starting" | "countdown" | "playing" | "reveal" | "finished";
export type Role = "player" | "spectator";
export type Mode = "solo" | "teams";
export interface RoomPacket { version: number; now: number; me: string; state?: RoomState; error?: string; heartbeatIn?: number }
export const POLLING_HEARTBEAT_MS = 30000;
export interface Team {
  id: string;
  name: string;
  color: number;
  score: number;
  locked: boolean;
}
export interface PlayerResult {
  id: string;
  name: string;
  score: number;
  teamId?: string;
}
export interface TeamResult extends Team {
  members: PlayerResult[];
}
export interface Player {
  id: string;
  name: string;
  score: number;
  ready: boolean;
  online: boolean;
  locked: boolean;
  skipped: boolean;
  role: Role;
  leaveAt: number;
  tpzIntro?: boolean;
  teamId?: string;
}
export interface RoomState {
  matchId?: string;
  code: string;
  host: string;
  players: Player[];
  mode: Mode;
  teams: Team[];
  teamResults: TeamResult[];
  phase: Phase;
  duration: 15 | 30;
  randomStart: boolean;
  audioOffset: number;
  board: number[];
  removed: number[];
  round: number;
  total: number;
  deadline: number;
  startsAt: number;
  audio: string | null;
  answer: number | null;
  winner: string | null;
  showWorks: boolean;
  results: PlayerResult[];
}
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const MAX_SPECTATORS = 16;
export const MAX_TEAMS = 8;
export const ROOM_CODE_PATTERN = /^\d{4}$/;
export function randomRoomCode() {
  const value = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(Math.floor(value / 0x100000000 * 10000)).padStart(4, "0");
}
