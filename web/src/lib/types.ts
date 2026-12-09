// Mirrors the backend API contract (rizome-cloud/server). Keep in sync with it.

export type Role = 'admin' | 'operator' | 'viewer'

export interface Me {
  id: number
  email: string
  role: Role
}

export interface User extends Me {
  created_at: string
}

/** A rizome engine error. */
export interface Err {
  code: string
  node?: string
  pos?: { file?: string; line?: number }
  message: string
  fix?: string
}

export interface Project {
  id: number
  name: string
  repo_url: string
  branch: string
  path: string
  commit: string | null
  commit_subject?: string | null // subject line of `commit`
  synced_at: string | null
  sync_error: Err[] | null // rizome errors from the last sync; non-empty = cannot be planned from
  postgres: number | null
  created_at: string
  drift_targets?: number // targets of this project with drift (MV-19); being added to the backend
  target_count?: number
}

export interface ProjectDetail extends Project {
  profiles: string[]
  versions: string[]
}

export interface DriftItem {
  node: string
  stored_live_hash: string
  live_hash: string
}

export interface NodeChange {
  node: string
  base: string
  new: string
  change: string
  op: string
}

export interface TargetStatus {
  checked_at: string
  error: string | null
  errors?: Err[] | null
  current: { version?: string; snapshot?: string } | null
  nodes_recorded: number
  drift: DriftItem[] | null // null means none
  pending: NodeChange[] | null // null means none
}

export interface Target {
  id: number
  project_id: number
  name: string
  environment: string
  profile: string
  require_approval: boolean
  allow_force: boolean
  // Fields below are being added to the backend: may be absent, tolerate that.
  trusted?: boolean
  drift_interval_secs?: number
  drift_count?: number
  pending_count?: number
  last_apply?: { plan_id: number; at: string; applied: boolean; by: string } | null
  appliers?: { id: number; email: string }[] // users allowed to apply; admins always may
  created_at: string
  status: TargetStatus | null
}

export interface TargetInput {
  name: string
  environment: string
  url?: string // write-only; omit on PATCH to keep
  profile: string
  require_approval: boolean
  allow_force: boolean
  trusted?: boolean
  drift_interval_secs?: number
}

export interface Hazard {
  type: string
  message: string
}

export interface Step {
  online: boolean
  node?: string
  statements: string[] | null // null on an empty step (seen on ready plans)
  hazards?: string[]
}

export interface PlanResult {
  target: string
  server_major: number
  current: { version?: string; snapshot?: string }
  desired: { name: string; profile?: string; version?: string; snapshot: string }
  drift: DriftItem[] | null
  bases: Record<string, string> | null
  changes: NodeChange[] | null
  requirements: { node: string; sql: string; message: string; ok: boolean }[] | null
  plan: {
    steps: Step[] | null
    hazards: Hazard[] | null
    cost: unknown
    recreated?: string[]
  } | null
  sql: string
  errors?: Err[] | null
}

export type PlanStatus =
  | 'pending'
  | 'ready'
  | 'blocked'
  | 'failed'
  | 'approved'
  | 'applying'
  | 'applied'
  | 'apply_failed'

export interface Plan {
  id: number
  target_id: number
  target_name: string
  to: string
  commit: string
  status: PlanStatus
  created_by: string // email
  created_at: string
  approved_by: string | null // email
  approved_at: string | null
  applied_at: string | null
  approved_hazards: string[] | null
  errors: Err[] | null
  result: PlanResult | null
  apply_result: { applied: boolean; errors: Err[] | null } | null
  log?: string // timestamped run log lines
  profile?: string // being added to the backend
}

export interface AuditEntry {
  id: number
  at: string
  user_email: string
  action: string
  project_id: number | null
  target_id: number | null
  detail: unknown
}

// ---- Schema views (registry, lineage, ERD, commits, deployments) ----

export interface GraphNode {
  id: string // e.g. "table:public.account", "column:public.account.email"
  kind: string // table | column | index | function | view | extension | trigger | fk | ...
  feature: string
  parent: string // owning table id for columns/indexes/constraints, "" otherwise
  hash: string
  iface: string
  online: boolean
  file: string
  line: number
}

/** `from` uses `to`. */
export interface GraphEdge {
  from: string
  to: string
}

export interface Graph {
  nodes: GraphNode[] | null
  edges: GraphEdge[] | null
}

export interface NodeHistoryEntry {
  changeset: string
  change?: string
  created?: string
  feature?: string
  base: string
  new: string
  [k: string]: unknown
}

/** GET /projects/:id/nodes/:node. A node no longer in the schema comes back as
 * {node, removed: true, hash, history, current_changeset} only. */
export interface NodeCard {
  node: string
  removed?: boolean
  kind: string
  pos: { file?: string; line?: number }
  feature?: string
  own_feature?: string
  hash: string
  interface_hash: string
  uses: string[] | null
  used_by: string[] | null
  declared_uses?: string[] | null
  online?: boolean
  requires?: unknown
  sql: string
  history: NodeHistoryEntry[] | null
  current_changeset: string
}

export interface RegistryVersion {
  name: string // "clinic-basic/2.4.0"
  profile: string
  profile_revision: number | string
  created?: string
  created_by?: string
  commit?: string
  snapshot: string
  node_count: number
}

export interface RegistryTarget {
  id: number
  name: string
  environment: string
  profile: string
  version: string | null
  snapshot: string | null
  drift_count: number
  pending_count: number
  checked_at: string | null
  error?: string | null // target unreachable / status failed
}

export interface Registry {
  commit: string
  versions: RegistryVersion[] | null
  profiles: { name: string; node_count: number | null; error?: string | null }[] | null
  targets: RegistryTarget[] | null
}

export interface VersionDiff {
  from: string
  to: string
  added: string[] | null
  changed: string[] | null
  removed: string[] | null
}

export interface Commit {
  sha: string
  author: string
  date: string
  subject: string
}

export interface Deployment {
  plan_id: number
  project_id: number
  project_name: string
  target_id: number
  target_name: string
  environment: string
  status: PlanStatus
  to: string
  commit: string
  profile: string
  created_by: string
  created_at: string
  approved_by: string | null
  approved_at?: string | null
  applied_at: string | null
  changes: number
  hazards: string[]
  applied: boolean | null
  error: string | null
}

/** GET /projects/:id/nodes: every node of the project (MV-3 node list). */
export interface NodeListItem {
  id: string
  kind: string
  feature: string
  hash: string
  file: string
  line: number
}

/** GET /projects/:id/profiles/:name/resolution. Engine resolution; treat extra fields loosely. */
export interface ProfileResolution {
  resolution: {
    shipped?: string[] | null
    left_out?: { node: string; reason: string }[] | null
    behavioural_left_out?: { node: string; reason: string }[] | null
    refused?: unknown
    [k: string]: unknown
  } | null
  errors: Err[] | null
}
