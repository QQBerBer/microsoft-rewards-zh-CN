import fs from 'node:fs'
import path from 'node:path'

export interface CategoryMark {
    doneAt: string
    points?: number
}

export interface LedgerRunRecord {
    at: string
    source: string
    forced: boolean
    outcome?: string
}

export interface LedgerDayAccount {
    categories: Record<string, CategoryMark>
    runs: LedgerRunRecord[]
}

export interface BotWarningState {
    active: boolean
    detectedAt: string
    cooldownUntil: string
    lastSeenAt?: string
    clearNote?: string
    clearedAt?: string
    clearSource?: string
    history: Array<{ at: string; event: string; note?: string; source?: string }>
}

export interface LedgerAuditEntry {
    at: string
    type: string
    [key: string]: unknown
}

export interface LedgerData {
    version: 1
    days: Record<string, Record<string, LedgerDayAccount>>
    botWarnings: Record<string, BotWarningState>
    audit: LedgerAuditEntry[]
}

const KEEP_DAYS = 14
const MAX_AUDIT = 500

function emptyLedger(): LedgerData {
    return { version: 1, days: {}, botWarnings: {}, audit: [] }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalise(data: unknown): LedgerData {
    const ledger = emptyLedger()
    if (!isRecord(data)) return ledger
    if (isRecord(data.days)) {
        for (const [day, accounts] of Object.entries(data.days)) {
            if (!isRecord(accounts)) continue
            const dayOut: Record<string, LedgerDayAccount> = {}
            for (const [email, state] of Object.entries(accounts)) {
                if (!isRecord(state)) continue
                const categories: Record<string, CategoryMark> = {}
                if (isRecord(state.categories)) {
                    for (const [name, mark] of Object.entries(state.categories)) {
                        if (!isRecord(mark) || typeof mark.doneAt !== 'string') continue
                        categories[name] = {
                            doneAt: mark.doneAt,
                            ...(typeof mark.points === 'number' ? { points: mark.points } : {})
                        }
                    }
                }
                const runs: LedgerRunRecord[] = Array.isArray(state.runs)
                    ? state.runs
                          .filter(isRecord)
                          .map(run => ({
                              at: typeof run.at === 'string' ? run.at : new Date().toISOString(),
                              source: typeof run.source === 'string' ? run.source : 'unknown',
                              forced: run.forced === true,
                              ...(typeof run.outcome === 'string' ? { outcome: run.outcome } : {})
                          }))
                    : []
                dayOut[email] = { categories, runs }
            }
            ledger.days[day] = dayOut
        }
    }
    if (isRecord(data.botWarnings)) {
        for (const [email, value] of Object.entries(data.botWarnings)) {
            if (!isRecord(value)) continue
            if (typeof value.detectedAt !== 'string' || typeof value.cooldownUntil !== 'string') continue
            ledger.botWarnings[email] = {
                active: value.active === true,
                detectedAt: value.detectedAt,
                cooldownUntil: value.cooldownUntil,
                ...(typeof value.lastSeenAt === 'string' ? { lastSeenAt: value.lastSeenAt } : {}),
                ...(typeof value.clearNote === 'string' ? { clearNote: value.clearNote } : {}),
                ...(typeof value.clearedAt === 'string' ? { clearedAt: value.clearedAt } : {}),
                ...(typeof value.clearSource === 'string' ? { clearSource: value.clearSource } : {}),
                history: Array.isArray(value.history)
                    ? value.history.filter(isRecord).map(entry => ({
                          at: typeof entry.at === 'string' ? entry.at : '',
                          event: typeof entry.event === 'string' ? entry.event : 'unknown',
                          ...(typeof entry.note === 'string' ? { note: entry.note } : {}),
                          ...(typeof entry.source === 'string' ? { source: entry.source } : {})
                      }))
                    : []
            }
        }
    }
    if (Array.isArray(data.audit)) {
        ledger.audit = data.audit.filter(isRecord).map(entry => ({ ...entry, at: String(entry.at ?? ''), type: String(entry.type ?? 'unknown') }))
    }
    return ledger
}

export class DailyLedger {
    private readonly file: string
    private data: LedgerData
    private corruptReason: string | null = null
    private corruptBackup: string | null = null

    constructor(sessionPath: string) {
        const dir = path.resolve(process.cwd(), sessionPath)
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
        this.file = path.join(dir, 'run-ledger.json')
        this.data = this.read()
    }

    isHealthy(): boolean {
        return this.corruptReason === null
    }

    getCorruptReason(): string | null {
        return this.corruptReason
    }

    getCorruptBackupPath(): string | null {
        return this.corruptBackup
    }

    private markCorrupt(reason: string): LedgerData {
        if (this.corruptReason === null) {
            try {
                const backup = `${this.file}.corrupt-${Date.now()}`
                fs.copyFileSync(this.file, backup)
                this.corruptBackup = backup
            } catch {}
            this.corruptReason = reason
        }
        return emptyLedger()
    }

    private withLock<T>(fn: () => T): T {
        if (this.corruptReason !== null) {
            throw new Error(`run-ledger.json is corrupt (${this.corruptReason}); refusing to modify it`)
        }
        const lockFile = `${this.file}.lock`
        const deadline = Date.now() + 5000
        let fd: number | null = null
        while (fd === null) {
            try {
                fd = fs.openSync(lockFile, 'wx', 0o600)
            } catch (error) {
                if ((error as { code?: string }).code !== 'EEXIST') throw error
                try {
                    const stat = fs.statSync(lockFile)
                    if (Date.now() - stat.mtimeMs > 10000) {
                        fs.unlinkSync(lockFile)
                        continue
                    }
                } catch {}
                if (Date.now() > deadline) throw new Error(`Timed out waiting for ledger lock: ${lockFile}`)
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
            }
        }
        try {
            return fn()
        } finally {
            try {
                if (fd !== null) fs.closeSync(fd)
            } catch {}
            try {
                fs.unlinkSync(lockFile)
            } catch {}
        }
    }

    /** Rewards/ledger day key in the configured TZ (YYYY-MM-DD). */
    static todayKey(now: Date = new Date()): string {
        const timeZone = process.env.TZ || undefined
        try {
            return new Intl.DateTimeFormat('en-CA', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(now)
        } catch {
            const offset = now.getTimezoneOffset() * 60000
            return new Date(now.getTime() - offset).toISOString().slice(0, 10)
        }
    }

    private read(): LedgerData {
        if (!fs.existsSync(this.file)) return emptyLedger()
        let parsed: unknown
        try {
            parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'))
        } catch (error) {
            return this.markCorrupt(`invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (!isRecord(parsed)) return this.markCorrupt('root value is not an object')
        const shapeOk =
            (parsed.version === undefined || parsed.version === 1) &&
            (parsed.days === undefined || isRecord(parsed.days)) &&
            (parsed.botWarnings === undefined || isRecord(parsed.botWarnings)) &&
            (parsed.audit === undefined || Array.isArray(parsed.audit))
        if (!shapeOk) return this.markCorrupt('unexpected schema')
        try {
            return normalise(parsed)
        } catch (error) {
            return this.markCorrupt(`could not normalise ledger: ${error instanceof Error ? error.message : String(error)}`)
        }
    }

    private reload(): void {
        this.data = this.read()
        if (this.corruptReason !== null) {
            throw new Error(`run-ledger.json is corrupt (${this.corruptReason}); refusing to continue`)
        }
    }

    private save(): void {
        try {
            fs.chmodSync(this.file, 0o600)
        } catch {}
        const tmp = `${this.file}.${process.pid}.tmp`
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 })
        fs.renameSync(tmp, this.file)
    }

    private pruneDays(): void {
        const days = Object.keys(this.data.days).sort()
        while (days.length > KEEP_DAYS) {
            const oldest = days.shift()
            if (oldest) delete this.data.days[oldest]
        }
    }

    private ensureDay(email: string, date: string): LedgerDayAccount {
        const day = (this.data.days[date] ??= {})
        return (day[email] ??= { categories: {}, runs: [] })
    }

    isCategoryDone(email: string, category: string, date: string): boolean {
        return Boolean(this.data.days[date]?.[email]?.categories?.[category])
    }

    markCategory(email: string, category: string, date: string, meta: { points?: number } = {}): void {
        this.withLock(() => {
            this.reload()
            const account = this.ensureDay(email, date)
            account.categories[category] = { doneAt: new Date().toISOString(), ...meta }
            this.pruneDays()
            this.save()
        })
    }

    recordRun(email: string, date: string, info: { source: string; forced: boolean; outcome?: string }): void {
        this.withLock(() => {
            this.reload()
            const at = new Date().toISOString()
            const account = this.ensureDay(email, date)
            account.runs.push({ at, source: info.source, forced: info.forced, ...(info.outcome ? { outcome: info.outcome } : {}) })
            if (account.runs.length > 30) account.runs.splice(0, account.runs.length - 30)
            if (info.forced) {
                this.appendAuditInternal({
                    at,
                    type: 'force-rerun',
                    email,
                    date,
                    source: info.source
                })
            }
            this.pruneDays()
            this.save()
        })
    }

    appendAudit(entry: { at?: string; type: string; [key: string]: unknown }): void {
        this.withLock(() => {
            this.reload()
            const { at, ...rest } = entry
            this.appendAuditInternal({ at: at ?? new Date().toISOString(), ...rest })
            this.save()
        })
    }

    private appendAuditInternal(entry: LedgerAuditEntry): void {
        this.data.audit.push(entry)
        if (this.data.audit.length > MAX_AUDIT) this.data.audit.splice(0, this.data.audit.length - MAX_AUDIT)
    }

    getBotWarning(email: string): BotWarningState | null {
        this.reload()
        return this.data.botWarnings[email] ?? null
    }

    recordBotWarning(email: string, options: { days: number; source?: string; note?: string }): BotWarningState {
        return this.withLock(() => {
            this.reload()
            const now = new Date()
            const until = new Date(now.getTime() + Math.max(1, options.days) * 24 * 60 * 60 * 1000)
            const existing = this.data.botWarnings[email]
            const history = existing?.history ?? []
            history.push({
                at: now.toISOString(),
                event: existing?.active ? 'cooldown-extended' : 'detected',
                ...(options.note ? { note: options.note } : {}),
                ...(options.source ? { source: options.source } : {})
            })
            const state: BotWarningState = {
                active: true,
                detectedAt: existing?.active ? existing.detectedAt : now.toISOString(),
                lastSeenAt: now.toISOString(),
                cooldownUntil: until.toISOString(),
                history: history.slice(-50)
            }
            this.data.botWarnings[email] = state
            this.appendAuditInternal({
                at: now.toISOString(),
                type: 'bot-warning-detected',
                email,
                cooldownUntil: state.cooldownUntil,
                source: options.source ?? 'run'
            })
            this.save()
            return state
        })
    }

    /** Manual release is always recorded in history and audit. */
    clearBotWarning(email: string, options: { note?: string; source?: string } = {}): BotWarningState | null {
        return this.withLock(() => {
            this.reload()
            const existing = this.data.botWarnings[email]
            if (!existing) return null
            const now = new Date().toISOString()
            const state: BotWarningState = {
                ...existing,
                active: false,
                clearedAt: now,
                clearSource: options.source ?? 'manual',
                ...(options.note ? { clearNote: options.note } : {}),
                history: [
                    ...(existing.history ?? []),
                    {
                        at: now,
                        event: 'cleared-manually',
                        ...(options.note ? { note: options.note } : {}),
                        ...(options.source ? { source: options.source } : {})
                    }
                ].slice(-50)
            }
            this.data.botWarnings[email] = state
            this.appendAuditInternal({
                at: now,
                type: 'bot-warning-cleared',
                email,
                note: options.note ?? '',
                source: options.source ?? 'manual'
            })
            this.save()
            return state
        })
    }
}
