// The status a person shows. It is the agent status, except that an open
// trust dialog always counts as "needs you": the agent waits for the user,
// whatever its last hook said.
import type { AgentStatus, FolderState } from '../types'

export type Status = AgentStatus

export function shownStatus(f: Pick<FolderState, 'status' | 'screen'>): Status {
  return f.screen === 'trust' && f.status !== 'stopped' ? 'attention' : f.status
}
