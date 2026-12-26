// The places in the lounge and what people do there. Shared by the
// simulation (who sits where) and the drawings.

export type Station =
  | 'console' | 'talk' | 'sofa' | 'pong' // two places next to each other
  | 'bed' | 'arcade' | 'stool' | 'table' | 'rug' | 'treadmill' // one place

export type Activity =
  | 'nap' | 'bag' // asleep in a bed, or in a sleeping bag anywhere else
  | 'bedphone' | 'game' | 'drink' | 'chat' | 'tiktok' | 'coffee' | 'pong' | 'ramen' | 'arcade' | 'guitar'
  | 'dance' | 'lift' | 'run'

// The order in which the lounge is filled.
export const PAIRS: readonly Station[] = ['console', 'talk', 'sofa', 'pong']
export const SINGLES: readonly Station[] = ['bed', 'arcade', 'stool', 'bed', 'table', 'rug', 'treadmill', 'bed']

// What an idle person can do at each station. Two people at one table or on
// one sofa can also talk (chat).
export const IDLE_AT: Record<Station, readonly Activity[]> = {
  console: ['game'],
  talk: ['drink'],
  sofa: ['tiktok', 'coffee'],
  pong: ['pong'],
  bed: ['bedphone'],
  arcade: ['arcade'],
  stool: ['guitar'],
  table: ['ramen'],
  rug: ['dance', 'lift'],
  treadmill: ['run'],
}
