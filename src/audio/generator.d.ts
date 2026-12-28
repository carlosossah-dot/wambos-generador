import type { Settings } from './engine'

export function sweepHz(sweep: Pick<Settings, 'shape' | 'down' | 'from' | 'to'> & { steps: number[] }, progress: number): number
