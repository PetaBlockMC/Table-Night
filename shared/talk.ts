/** Table talk: the live chat a DM can open. Every frame is JSON, checked by the server. */
export const MAX_TALK = 1000,
  MAX_ROOMS = 12,
  MAX_ROOM_NAME = 40,
  /** Messages kept in each room. */
  KEPT = 300,
  /** People in voice. Each sends to every other, so more would strain their connections. */
  MAX_VOICE = 12,
  /** The longest connection description passed on. */
  MAX_SDP = 7000
/** The room everyone starts in. It is always open and can't be removed. */
export const MAIN = 'main'
/** Sent as a WebSocket subprotocol, followed by the private key, so the key is never in an address. */
export const PROTOCOL = 'table-talk'
/** Why a picture can't be used: it was never sent, was already said, or went with a chat that closed. */
export const PICTURE_GONE = 'That picture is gone. Send it again.'
/** Codes a connection is closed with, which mean "don't come back". */
export const GONE = 4001

export interface TalkRoom {
  id: string
  name: string
  /** Anyone may walk in. Others are for chosen people. */
  open: boolean
  /** Players in it now. */
  here: string[]
  /** Who may enter a room that isn't open. Only sent to the DM. */
  guests?: string[]
  /** Who is in voice here. */
  voice?: InVoice[]
}
export interface InVoice {
  /** Of the person, not the connection. */
  id: string
  dm: boolean
  muted: boolean
}
/** Someone your page has a voice connection to. */
export interface Caller {
  /** Of their connection: a new one each time they join. */
  id: string
  member: string
  dm: boolean
  muted: boolean
  /** Whether your voice may go to them, and theirs to you. The DM's page stays connected to every room. */
  send: boolean
  hear: boolean
}
export interface Relay {
  urls: string[]
  username: string
  credential: string
}
export interface TalkPicture {
  id: string
  width: number
  height: number
}
export interface TalkMessage {
  id: number
  room: string
  from: string
  name: string
  dm: boolean
  /** Said by the DM to every room at once. */
  all: boolean
  text: string
  picture?: TalkPicture
  at: number
  /** Only sent to whoever said it. */
  key?: string
}
export interface TalkState {
  t: 'state'
  open: boolean
  /** Only the DM can move people. */
  locked: boolean
  rooms: TalkRoom[]
  /** The room you are in. The DM is in none, and sees them all. */
  room: string | null
  /** Only sent to the DM: where each player who has been moved or has walked is. */
  places?: Record<string, string>
  online?: string[]
  /** Voice can be used on this site. */
  calls?: boolean
}
/** Two browsers agreeing on a connection, through the server. */
export interface Signal {
  /** Tells one try from another. */
  call: string
  kind: 'offer' | 'answer'
  sdp: string
}
export type FromServer =
  | TalkState
  | { t: 'log'; room: string; messages: TalkMessage[] }
  | { t: 'msg'; message: TalkMessage }
  | { t: 'moved'; room: string; by: 'dm' | 'me' }
  | { t: 'gone'; room: string; id: number }
  /** Someone's name or avatar changed. */
  | { t: 'party' }
  /** You are in voice. The relay comes once, when you join. */
  | { t: 'voice'; id: string; room: string; all: boolean; callers: Caller[]; relay?: Relay }
  /** You are no longer in voice, or couldn't join. Kept: only a new pass was refused. */
  | { t: 'unvoice'; why: string; kept?: true }
  | ({ t: 'sig'; from: string } & Signal)
  /** A message sent again was already heard. */
  | { t: 'ok'; key: string }
  | { t: 'no'; error: string; key?: string }
export type FromClient =
  | { t: 'say'; room: string; text: string; key: string; picture?: string }
  | { t: 'del'; room: string; id: number }
  | { t: 'go'; room: string }
  | { t: 'voice'; muted: boolean; room?: string }
  | { t: 'unvoice' }
  | { t: 'mute'; on: boolean }
  | ({ t: 'sig'; to: string } & Signal)
  // The DM's own.
  | { t: 'open' }
  | { t: 'close' }
  /** Where the DM's voice is, and whether every room hears it. */
  | { t: 'stand'; room: string }
  | { t: 'aloud'; on: boolean }
  | { t: 'lock'; on: boolean }
  | { t: 'all'; text: string; key: string; picture?: string }
  /** One room's messages, or every room's. */
  | { t: 'clear'; room?: string }
  | { t: 'read'; room: string }
  | { t: 'room'; id?: string; name: string; open: boolean }
  | { t: 'remove'; room: string }
  | { t: 'guest'; room: string; member: string; on: boolean }
  | { t: 'move'; member: string; room: string }
  | { t: 'gather'; room: string; members: string[] }
