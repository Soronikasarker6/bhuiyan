import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Dialog } from '@ui5/webcomponents-react/Dialog'
import { Bar } from '@ui5/webcomponents-react/Bar'
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Download,
  HardDrive,
  Link2,
  Lock,
  PlayCircle,
  PlugZap,
  ShieldCheck,
  Unlink,
} from 'lucide-react'
import { toast } from 'sonner'
import { Section } from '@/components/PageHeader'
import { StatCard } from '@/components/StatCard'
import { EmptyState } from '@/components/EmptyState'
import { PageSkeleton } from '@/components/PageSkeleton'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/misc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePageHeader } from '@/hooks/usePageHeader'
import {
  offsiteBackupService,
  type BackupDownloadRecord,
  type BackupKind,
  type BackupRunInfo,
  type BackupStatus,
} from '@/services/api/offsiteBackupService'
import { formatDateTime } from '@/utils/format'

/**
 * The Backup console at `/backup` — a standalone page outside the main app
 * shell (see BackupLayout). Admin only (BACKUP_MANAGE, enforced by every endpoint).
 *
 * The daily 02:00 backup, its Google Drive destination, and the means to hand
 * the client their data on request. "Latest verified backup" here always
 * means the newest backup that reached Google Drive with matching checksums —
 * the server decides that, not this page.
 */
export default function BackupsPage() {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [runs, setRuns] = useState<BackupRunInfo[]>([])
  const [page, setPage] = useState(1)
  const [lastPage, setLastPage] = useState(1)
  const [downloads, setDownloads] = useState<BackupDownloadRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [testing, setTesting] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [showRestore, setShowRestore] = useState(false)
  const [params, setParams] = useSearchParams()
  const wasRunning = useRef(false)

  const load = useCallback(async () => {
    try {
      const [s, r, d] = await Promise.all([
        offsiteBackupService.status(),
        offsiteBackupService.runs(page),
        offsiteBackupService.downloads(),
      ])
      setStatus(s)
      setRuns(r.data)
      setLastPage(r.meta.lastPage)
      setDownloads(d)

      if (wasRunning.current && !s.running && s.latestRun) {
        const run = s.latestRun
        if (run.status === 'uploaded') toast.success('Backup uploaded to Google Drive and verified')
        else toast.error('Backup did not complete off-site', { description: run.error ?? undefined })
      }
      wasRunning.current = s.running
    } catch (error) {
      toast.error('Could not load backup status', { description: error instanceof Error ? error.message : undefined })
    } finally {
      setLoading(false)
    }
  }, [page])

  useEffect(() => {
    load()
  }, [load])

  // Poll while a backup is in progress.
  useEffect(() => {
    if (!status?.running) return
    const timer = window.setInterval(load, 4000)
    return () => window.clearInterval(timer)
  }, [status?.running, load])

  // Result of the Google consent screen (the backend redirects back here).
  useEffect(() => {
    const drive = params.get('drive')
    if (!drive) return
    if (drive === 'connected') toast.success('Google Drive connected')
    else toast.error('Google Drive was not connected', { description: params.get('message') ?? undefined })
    params.delete('drive')
    params.delete('message')
    setParams(params, { replace: true })
  }, [params, setParams])

  const runNow = async () => {
    setStarting(true)
    try {
      await offsiteBackupService.runNow()
      toast.info('Backup started', { description: 'This page updates when it finishes.' })
      wasRunning.current = true
      await load()
    } catch (error) {
      toast.error('Could not start a backup', { description: error instanceof Error ? error.message : undefined })
    } finally {
      setStarting(false)
    }
  }

  const download = async (kind: BackupKind, runId?: number) => {
    const key = `${runId ?? 'latest'}-${kind}`
    setDownloading(key)
    try {
      const { filename } = await offsiteBackupService.download(kind, runId)
      toast.success('Backup downloaded', { description: `${filename} — checksum verified by the server. Recorded in the audit log.` })
      offsiteBackupService.downloads().then(setDownloads).catch(() => undefined)
    } catch (error) {
      toast.error('Could not download the backup', { description: error instanceof Error ? error.message : undefined })
    } finally {
      setDownloading(null)
    }
  }

  const testDrive = async () => {
    setTesting(true)
    try {
      const result = await offsiteBackupService.testDrive()
      toast.success('Google Drive connection works', { description: result.message })
    } catch (error) {
      toast.error('Google Drive connection failed', { description: error instanceof Error ? error.message : undefined })
    } finally {
      setTesting(false)
      load()
    }
  }

  const connect = async () => {
    setConnecting(true)
    try {
      window.location.href = await offsiteBackupService.connectUrl()
    } catch (error) {
      setConnecting(false)
      toast.error('Could not start Google sign-in', { description: error instanceof Error ? error.message : undefined })
    }
  }

  const disconnect = async () => {
    try {
      await offsiteBackupService.disconnect()
      toast.success('Google Drive disconnected', { description: 'Existing backups remain in the Drive folder.' })
      await load()
    } catch (error) {
      toast.error('Could not disconnect', { description: error instanceof Error ? error.message : undefined })
    }
  }

  const latest = status?.latestUploaded ?? null

  usePageHeader({
    title: 'Backups',
    description:
      'Automatic daily backup of the database and uploaded files to the company’s own Google Drive, plus emergency download of the latest verified copy. Administrators only.',
    actions: (
      <>
        <Button variant="outline" onClick={() => setShowRestore(true)}>
          <BookOpen />
          Restore instructions
        </Button>
        <Button onClick={runNow} loading={starting || Boolean(status?.running)} disabled={status?.running}>
          <PlayCircle />
          {status?.running ? 'Backup running…' : 'Run backup now'}
        </Button>
      </>
    ),
  })

  if (loading || !status) return <PageSkeleton />

  const problem = status.lastProblem

  return (
    <div className="space-y-5">
      {!status.encryption.configured && (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-[0.8125rem]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
          <div>
            <p className="font-semibold text-destructive">Backups are blocked: no encryption key is configured</p>
            <p className="mt-0.5 text-muted-foreground">
              Every backup is encrypted before it leaves the server, and none will run without a key. On the server, run{' '}
              <code>php artisan backup:generate-key</code>, put the result in <code>.env</code> as{' '}
              <code>BACKUP_ENCRYPTION_KEY</code>, and keep a copy of the key off the server.
            </p>
          </div>
        </div>
      )}

      {problem && (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-[0.8125rem]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
          <div>
            <p className="font-semibold text-destructive">
              {problem.status === 'failed' ? 'The last backup failed' : 'The last backup did not reach Google Drive'}
              {' '}— {formatDateTime(problem.startedAt)}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {problem.failedStage && <span className="font-medium">Stage: {problem.failedStage}. </span>}
              {problem.error}
            </p>
          </div>
        </div>
      )}

      {/* ------------------------------------------------ summary */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Latest successful backup"
          icon={ShieldCheck}
          accent="success"
          value={status.latestVerified ? formatDateTime(status.latestVerified.verifiedAt) : 'None yet'}
          footer={status.latestVerified ? `Run #${status.latestVerified.id} · archives verified` : 'Run a backup to create one'}
        />
        <StatCard
          label="Latest Google Drive upload"
          icon={CloudUpload}
          accent="primary"
          value={latest ? formatDateTime(latest.uploadedAt) : 'None yet'}
          footer={latest ? `Run #${latest.id} · Drive checksum matched` : 'Nothing is off-site yet'}
        />
        <StatCard
          label="Backup size"
          icon={HardDrive}
          value={latest ? formatBytes(latest.totalSize) : status.latestVerified ? formatBytes(status.latestVerified.totalSize) : '—'}
          footer={
            latest
              ? `Database ${formatBytes(latest.dbSize)} · Files ${formatBytes(latest.filesSize)}`
              : 'Compressed size of the latest backup'
          }
        />
        <StatCard
          label="Upload status"
          icon={CalendarClock}
          accent="brass"
          value={<UploadStatusBadge run={status.latestRun} running={status.running} />}
          footer={`Daily at ${status.settings.schedule} · keeps ${status.settings.driveRetention} on Drive`}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* ------------------------------------------------ emergency delivery */}
        <Section
          title="Latest verified backup"
          description="For when the client asks for their data: the newest backup that was uploaded to Google Drive and passed checksum verification."
        >
          {latest ? (
            <div className="space-y-3 text-[0.8125rem]">
              <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
                <dt className="text-muted-foreground">Taken</dt>
                <dd className="font-medium">{formatDateTime(latest.startedAt)}</dd>
                <dt className="text-muted-foreground">Database</dt>
                <dd>
                  {latest.dbTables} tables, {latest.dbRows?.toLocaleString()} rows · {formatBytes(latest.dbSize)}
                </dd>
                <dt className="text-muted-foreground">Files</dt>
                <dd>
                  {latest.filesCount} files · {formatBytes(latest.filesSize)}
                </dd>
              </dl>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button onClick={() => download('bundle')} loading={downloading === 'latest-bundle'}>
                  <Download />
                  Download complete backup
                </Button>
                <Button variant="outline" size="sm" onClick={() => download('database')} loading={downloading === 'latest-database'}>
                  Database only
                </Button>
                <Button variant="outline" size="sm" onClick={() => download('files')} loading={downloading === 'latest-files'}>
                  Files only
                </Button>
              </div>
              <p className="text-2xs leading-relaxed text-muted-foreground">
                The server fetches the encrypted copy, checks it, decrypts it, and confirms it matches the archive verified
                at backup time. Then it sends you the ready-to-restore files. No Google Drive link is created or shared,
                and every download is recorded in the audit log. Hand the file over through a secure channel.
              </p>
            </div>
          ) : (
            <EmptyState
              icon={CloudUpload}
              title="No verified off-site backup yet"
              description="Connect Google Drive and run a backup. A backup counts here only after Google Drive confirms the upload's checksum."
            />
          )}
        </Section>

        {/* ------------------------------------------------ Google Drive */}
        <Section
          title="Google Drive storage"
          description={`Backups go to the “${status.drive.folderName}” folder in the connected Google account. The app can only see files it created there.`}
        >
          <div className="space-y-3 text-[0.8125rem]">
            <p className="flex items-start gap-2 rounded-md border border-border bg-secondary/40 px-3 py-2 text-2xs leading-relaxed">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {status.encryption.configured ? (
                <span>
                  Encrypted before upload with {status.encryption.algorithm}. Key fingerprint{' '}
                  <code>{status.encryption.keyId}</code>. Files in Google Drive cannot be read without this key, so keep
                  its offline copy safe.
                </span>
              ) : (
                <span className="text-destructive">No encryption key configured. Nothing will be uploaded.</span>
              )}
            </p>
            {!status.drive.configured ? (
              <p className="rounded-md border border-brass-200 bg-brass-50/60 px-3 py-2 text-brass-800">
                Not configured on the server. Set <code>GOOGLE_DRIVE_CLIENT_ID</code> and{' '}
                <code>GOOGLE_DRIVE_CLIENT_SECRET</code> in the backend <code>.env</code> (see the restore instructions
                / deployment guide).
              </p>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  {status.drive.connected ? (
                    <Badge variant="success">Connected</Badge>
                  ) : (
                    <Badge variant="destructive">Not connected</Badge>
                  )}
                  {status.drive.source === 'environment' && (
                    <span className="ml-2 text-2xs text-muted-foreground">(token set in server .env)</span>
                  )}
                </dd>
                {status.drive.accountEmail && (
                  <>
                    <dt className="text-muted-foreground">Account</dt>
                    <dd className="font-medium">{status.drive.accountEmail}</dd>
                  </>
                )}
                {status.drive.connectedAt && (
                  <>
                    <dt className="text-muted-foreground">Connected</dt>
                    <dd>{formatDateTime(status.drive.connectedAt)}</dd>
                  </>
                )}
                {status.drive.lastCheckedAt && (
                  <>
                    <dt className="text-muted-foreground">Last checked</dt>
                    <dd>{formatDateTime(status.drive.lastCheckedAt)}</dd>
                  </>
                )}
                {status.drive.lastError && (
                  <>
                    <dt className="text-muted-foreground">Last error</dt>
                    <dd className="text-destructive">{status.drive.lastError}</dd>
                  </>
                )}
              </dl>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {status.drive.configured && status.drive.source !== 'environment' && (
                <Button variant={status.drive.connected ? 'outline' : 'default'} onClick={connect} loading={connecting}>
                  <Link2 />
                  {status.drive.connected ? 'Reconnect Google Drive' : 'Connect Google Drive'}
                </Button>
              )}
              <Button variant="outline" onClick={testDrive} loading={testing} disabled={!status.drive.connected}>
                <PlugZap />
                Test connection
              </Button>
              {status.drive.connected && status.drive.source === 'admin' && (
                <Button variant="ghost" onClick={() => setConfirmDisconnect(true)}>
                  <Unlink />
                  Disconnect
                </Button>
              )}
            </div>
          </div>
        </Section>
      </div>

      {/* ------------------------------------------------ history */}
      <Section title="Backup history" description="Every backup attempt, newest first. Click a row for its step-by-step log." noPadding>
        {runs.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={HardDrive} title="No backups yet" description="The first scheduled backup runs tonight, or press “Run backup now”." />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead>Started</TableHead>
                  <TableHead>Trigger</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Contents</TableHead>
                  <TableHead>Stored on</TableHead>
                  <TableHead className="text-right">Download</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <Fragment key={run.id}>
                    <TableRow className="cursor-pointer" onClick={() => setExpanded(expanded === run.id ? null : run.id)}>
                      <TableCell>
                        {expanded === run.id ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="font-medium">{formatDateTime(run.startedAt)}</span>
                        <span className="ml-1.5 text-2xs text-muted-foreground">#{run.id}</span>
                      </TableCell>
                      <TableCell className="capitalize">
                        {run.trigger}
                        {run.triggeredBy && <span className="block text-2xs text-muted-foreground">{run.triggeredBy}</span>}
                      </TableCell>
                      <TableCell>
                        <UploadStatusBadge run={run} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{run.totalSize ? formatBytes(run.totalSize) : '—'}</TableCell>
                      <TableCell className="text-2xs text-muted-foreground">
                        {run.dbTables != null && `${run.dbTables} tables, ${run.dbRows?.toLocaleString()} rows`}
                        {run.filesCount != null && <span className="block">{run.filesCount} files</span>}
                      </TableCell>
                      <TableCell className="text-2xs">
                        {run.encrypted && <Badge variant="success" className="mr-1">Encrypted</Badge>}
                        {run.onDrive && <Badge variant="primary" className="mr-1">Drive</Badge>}
                        {run.onServer && <Badge variant="outline">Server</Badge>}
                        {run.drivePurgedAt && <span className="block text-muted-foreground">Removed from Drive (retention)</span>}
                      </TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        {run.downloadable ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => download('bundle', run.id)}
                            loading={downloading === `${run.id}-bundle`}
                          >
                            <Download />
                            Download
                          </Button>
                        ) : (
                          <span className="text-2xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                    {expanded === run.id && (
                      <TableRow>
                        <TableCell />
                        <TableCell colSpan={7} className="bg-secondary/30">
                          {run.error && (
                            <p className="mb-2 text-[0.8125rem] text-destructive">
                              <span className="font-semibold">Reason{run.failedStage ? ` (${run.failedStage})` : ''}:</span> {run.error}
                            </p>
                          )}
                          <div className="mb-2 text-2xs text-muted-foreground">
                            {run.dbFilename && <div>Database: {run.dbFilename}</div>}
                            {run.filesFilename && <div>Files: {run.filesFilename}</div>}
                          </div>
                          <ol className="space-y-0.5 text-2xs">
                            {(run.log ?? []).map((entry, i) => (
                              <li key={i}>
                                <span className="text-muted-foreground">{formatDateTime(entry.at)}</span> — {entry.message}
                              </li>
                            ))}
                          </ol>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            {lastPage > 1 && (
              <div className="flex items-center justify-end gap-2 border-t border-border p-3 text-xs">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Newer
                </Button>
                <span className="text-muted-foreground">
                  Page {page} of {lastPage}
                </span>
                <Button size="sm" variant="outline" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                  Older
                </Button>
              </div>
            )}
          </>
        )}
      </Section>

      {/* ------------------------------------------------ download audit */}
      <Section title="Recent backup downloads" description="Who took a copy of the data off the server, and when. From the audit log." noPadding>
        {downloads.length === 0 ? (
          <p className="p-4 text-[0.8125rem] text-muted-foreground">No backup has been downloaded yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>What</TableHead>
                <TableHead>From</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {downloads.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="whitespace-nowrap">{formatDateTime(d.performedAt)}</TableCell>
                  <TableCell>{d.performedBy}</TableCell>
                  <TableCell className="text-2xs">{d.summary}</TableCell>
                  <TableCell className="text-2xs text-muted-foreground">
                    {d.metadata?.source === 'google_drive' ? 'Google Drive' : d.metadata?.source === 'server' ? 'Server copy' : d.metadata?.source}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="Disconnect Google Drive?"
        description="Daily backups will stop going off-site until Drive is connected again. Backups already in the Drive folder are not deleted."
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      />

      <RestoreInstructions open={showRestore} onClose={() => setShowRestore(false)} />
    </div>
  )
}

function UploadStatusBadge({ run, running }: { run: BackupRunInfo | null; running?: boolean }) {
  if (running || run?.status === 'running') return <Badge variant="brass">Running…</Badge>
  if (!run) return <Badge variant="outline">No backups</Badge>
  if (run.status === 'uploaded') return <Badge variant="success">Uploaded &amp; verified</Badge>
  if (run.status === 'failed') return <Badge variant="destructive">Failed</Badge>
  if (run.uploadStatus === 'not_configured') return <Badge variant="destructive">Server only — Drive not connected</Badge>
  return <Badge variant="destructive">Upload failed</Badge>
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function RestoreInstructions({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      headerText="Restoring a backup"
      onClose={onClose}
      footer={<Bar design="Footer" endContent={<Button variant="ghost" onClick={onClose}>Close</Button>} />}
    >
      <div className="max-w-[40rem] space-y-3 p-1 text-[0.8125rem] leading-relaxed">
        <p className="text-muted-foreground">
          Each backup is two encrypted files: <code>…-db-….sql.gz.enc</code> (the whole database) and{' '}
          <code>…-files-….zip.enc</code> (uploaded documents and logos). “Download complete backup” gives you both
          already decrypted, in one zip with checksums and a README. Files taken straight from Google Drive need the
          backup encryption key. The full guide is <code>docs/BACKUP_AND_DISASTER_RECOVERY.md</code>.
        </p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong>Get the backup.</strong> Use “Download complete backup” here, or, if this server is gone, sign in to
            the company Google account at drive.google.com and open the <em>Bhuiyan Industry Backups</em> folder.
            Take the newest <code>.sql.gz.enc</code> from <em>Database</em> and the matching <code>.zip.enc</code>{' '}
            (same date and run number) from <em>Uploaded Files</em>.
          </li>
          <li>
            <strong>Have the encryption key ready</strong> from its offline copy (password manager or sealed printout).
            Without it, the Drive files cannot be opened. If you need to decrypt without the application:{' '}
            <code>php docs/tools/decrypt-backup.php FILE.enc</code>
          </li>
          <li>
            <strong>Set up the application</strong> on the new server: upload the code, run <code>composer install</code>,
            create an empty MySQL database, and fill in <code>.env</code>, including{' '}
            <code>BACKUP_ENCRYPTION_KEY</code>. Use the <em>original</em> <code>APP_KEY</code> if you still have it.
          </li>
          <li>
            <strong>Restore the database and files:</strong>
            <pre className="mt-1 overflow-x-auto rounded bg-secondary p-2 text-2xs">
              php artisan backup:restore bhuiyan-db-….sql.gz.enc --files=bhuiyan-files-….zip.enc --force
            </pre>
            The command decrypts and checks both archives before changing anything. With standard tools only, decrypt
            first, then run <code>gunzip -c bhuiyan-db-….sql.gz | mysql -u USER -p DBNAME</code> and unzip the files
            archive into <code>storage/app/</code>.
          </li>
          <li>
            <strong>Finish:</strong> run <code>php artisan migrate --force</code> (applies anything newer than the
            backup), then <code>php artisan storage:link</code>. Everyone signs in again. Reconnect Google Drive on
            this screen and add the cron job.
          </li>
        </ol>
        <p className="rounded-md border border-brass-200 bg-brass-50/60 px-3 py-2 text-2xs text-brass-800">
          To rehearse safely without touching live data, restore into a separate database:{' '}
          <code>php artisan backup:restore FILE.sql.gz.enc --database=bhuiyan_restore_test --compare</code>
        </p>
      </div>
    </Dialog>
  )
}
