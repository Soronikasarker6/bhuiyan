import { getToken, http } from './httpClient'
import { mapEntity } from './mappers'

/**
 * The Backup console at /backup (Admin only — every route is BACKUP_MANAGE-gated on the
 * server).
 *
 * Nothing here ever sees a Google credential: the OAuth client secret,
 * refresh token and access tokens stay on the server. Downloads come back as
 * verified file bytes streamed by the backend — never as a Google Drive link.
 */

export type BackupKind = 'bundle' | 'database' | 'files'

export interface BackupRunLogEntry {
  at: string
  message: string
}

export interface BackupRunInfo {
  id: number
  trigger: 'scheduled' | 'manual' | 'cli'
  triggeredBy: string | null
  status: 'running' | 'verified' | 'uploaded' | 'failed'
  uploadStatus: 'pending' | 'uploaded' | 'failed' | 'not_configured' | null
  failedStage: string | null
  error: string | null
  startedAt: string
  verifiedAt: string | null
  uploadedAt: string | null
  finishedAt: string | null
  dbFilename: string | null
  dbSize: number | null
  dbTables: number | null
  dbRows: number | null
  filesFilename: string | null
  filesSize: number | null
  filesCount: number | null
  totalSize: number
  encrypted: boolean
  encryptionKeyId: string | null
  onDrive: boolean
  onServer: boolean
  drivePurgedAt: string | null
  localPurgedAt: string | null
  downloadable: boolean
  log: BackupRunLogEntry[] | null
}

export interface BackupStatus {
  running: boolean
  latestRun: BackupRunInfo | null
  latestVerified: BackupRunInfo | null
  latestUploaded: BackupRunInfo | null
  lastProblem: BackupRunInfo | null
  drive: {
    configured: boolean
    connected: boolean
    source: 'environment' | 'admin' | null
    accountEmail: string | null
    connectedAt: string | null
    lastCheckedAt: string | null
    lastError: string | null
    folderName: string
  }
  /** Never the key — only whether one is set and its non-secret fingerprint. */
  encryption: { configured: boolean; keyId: string | null; algorithm: string }
  settings: { schedule: string; driveRetention: number; localRetention: number }
}

export interface BackupRunPage {
  data: BackupRunInfo[]
  meta: { total: number; lastPage: number; currentPage: number }
}

export interface BackupDownloadRecord {
  id: number
  performedAt: string
  performedBy: string
  summary: string
  ipAddress: string | null
  metadata: { run_id?: number; kind?: string; filename?: string; size?: number; source?: string } | null
}

export interface DriveTestResult {
  ok: boolean
  message: string
  accountEmail?: string | null
  free?: number | null
}

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api'

export const offsiteBackupService = {
  async status(): Promise<BackupStatus> {
    return mapEntity<BackupStatus>(await http.get('/backups/status'))
  },

  async runs(page = 1): Promise<BackupRunPage> {
    const raw = (await http.get(`/backups/runs?page=${page}&per_page=20`)) as { data: unknown[]; meta: unknown }
    // `log` entries are kept as-is; camelising them would be harmless but they are display-only.
    return mapEntity<BackupRunPage>(raw)
  },

  async downloads(): Promise<BackupDownloadRecord[]> {
    const raw = (await http.get('/backups/downloads')) as { data: Array<Record<string, unknown>> }
    // `metadata` keys are part of the stored audit record — keep them raw.
    return raw.data.map((row) => ({ ...mapEntity<BackupDownloadRecord>(row), metadata: row.metadata as BackupDownloadRecord['metadata'] }))
  },

  runNow(): Promise<{ message: string }> {
    return http.post('/backups/run')
  },

  testDrive(): Promise<DriveTestResult> {
    return http.post<DriveTestResult>('/backups/drive/test').then((r) => mapEntity<DriveTestResult>(r))
  },

  async connectUrl(): Promise<string> {
    const { url } = await http.post<{ url: string }>('/backups/drive/connect')
    return url
  },

  disconnect(): Promise<{ message: string }> {
    return http.delete('/backups/drive')
  },

  /**
   * Fetches a verified backup with the auth header (a plain link would carry
   * no token and be refused) and saves it under the server-given filename.
   * `runId` omitted = the latest verified, uploaded backup.
   */
  async download(kind: BackupKind, runId?: number): Promise<{ filename: string; sha256: string | null }> {
    const path = runId ? `/backups/runs/${runId}/download` : '/backups/latest/download'
    const token = getToken()
    const response = await fetch(`${BASE_URL}${path}?kind=${kind}`, {
      headers: { Accept: 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })

    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new Error(body?.message ?? `Download failed (${response.status}).`)
    }

    const disposition = response.headers.get('Content-Disposition') ?? ''
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)
    const filename = match ? decodeURIComponent(match[1]) : `bhuiyan-backup-${kind}.bin`
    const blob = await response.blob()

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)

    return { filename, sha256: response.headers.get('X-Backup-Sha256') }
  },
}
