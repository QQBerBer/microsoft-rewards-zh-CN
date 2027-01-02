import { AsyncLocalStorage } from 'node:async_hooks'
import cluster, { Worker } from 'cluster'
import type { BrowserContext, Cookie, Page } from 'patchright'
import pkg from '../package.json'

import type { BrowserFingerprintWithHeaders } from 'fingerprint-generator'

import Browser from './browser/Browser'
import BrowserFunc from './browser/BrowserFunc'
import BrowserUtils from './browser/BrowserUtils'
import ReactFunc from './browser/ReactFunc'
import type { PageSnapshot } from './browser/ReactFunc'

import { IpcLog, Logger } from './logging/Logger'
import Utils, { isBrowserClosedError } from './util/Utils'
import { loadAccounts, loadConfig } from './util/Load'
import { closeSessionStore, loadResolvedRegion, saveResolvedRegion } from './util/SessionStore'
import { DailyLedger } from './util/DailyLedger'
import {
    decideBonusLedger,
    decideSearchLedger,
    type BonusSearchOutcome,
    type SearchRunOutcome
} from './util/ActivityConfirmation'
import { checkNodeVersion } from './util/Validator'
import { normalizeCountry, resolveAccountLocale } from './util/Locale'
import type { AccountLocale } from './util/Locale'

import { Login } from './browser/auth/Login'
import Activities from './functions/Activities'
import { SearchManager } from './functions/activities/search/SearchManager'

import type { Account } from './interface/Account'
import HttpClient from './util/Http'
import { sendDiscord, flushDiscordQueue } from './logging/Discord'
import { sendNtfy, flushNtfyQueue } from './logging/Ntfy'
import { sendTelegram, flushTelegramQueue } from './logging/Telegram'
import type { DashboardData } from './interface/DashboardData'
import type { AppDashboardData } from './interface/AppDashBoardData'
import type { AppEarnablePoints } from './interface/Points'

interface ExecutionContext {
    isMobile: boolean
    account: Account
}

interface BrowserSession {
    context: BrowserContext
    fingerprint: BrowserFingerprintWithHeaders
}

interface AccountStats {
    email: string
    initialPoints: number
    finalPoints: number
    collectedPoints: number
    duration: number
    success: boolean
    skipped?: boolean
    skippedReason?: string
    error?: string
    appLineFailed?: boolean
}

interface AccountRunResult {
    initialPoints: number
    collectedPoints: number
    skippedForBotWarning?: boolean
    appLineFailed?: boolean
}

function isManualActionError(error: unknown): boolean {
    if (error && typeof error === 'object' && (error as { needsManualAction?: boolean }).needsManualAction === true) {
        return true
    }
    const message = error instanceof Error ? error.message : String(error)
    return /captcha|verify you are human|unusual activity|temporarily blocked|account has been locked|Login failed or aborted at state: (ACCOUNT_LOCKED|ERROR_ALERT|PASSKEY_ERROR|UNKNOWN)/i.test(
        message
    )
}

const executionContext = new AsyncLocalStorage<ExecutionContext>()

export function getCurrentContext(): ExecutionContext {
    const context = executionContext.getStore()
    if (!context) {
        return { isMobile: false, account: {} as Account }
    }
    return context
}

async function flushAllWebhooks(timeoutMs = 5000): Promise<void> {
    await Promise.allSettled([flushDiscordQueue(timeoutMs), flushNtfyQueue(timeoutMs), flushTelegramQueue(timeoutMs)])
    closeSessionStore()
}

interface UserData {
    userName: string
    geoLocale: string
    langCode: string
    timezoneOffset: string
    initialPoints: number
    currentPoints: number
    gainedPoints: number
}

export class MicrosoftRewardsBot {
    public logger: Logger
    public config
    public utils: Utils
    public activities: Activities = new Activities(this)
    public browser: { func: BrowserFunc; utils: BrowserUtils; react: ReactFunc }

    public mainMobilePage!: Page
    public mainDesktopPage!: Page

    public userData: UserData
    public accountLocale: AccountLocale

    public nextActions: Record<string, string> = {}
    public nextRouterStateTree = ''
    public reactSnapshot: PageSnapshot | null = null
    public reactSnapshots: { mobile: PageSnapshot | null; desktop: PageSnapshot | null } = {
        mobile: null,
        desktop: null
    }
    public searchTopicsCache: { key: string; topics: Promise<string[]> } | null = null

    public accessToken = ''
    public cookies: { mobile: Cookie[]; desktop: Cookie[] }
    private fingerprintMobile?: BrowserFingerprintWithHeaders
    private fingerprintDesktop?: BrowserFingerprintWithHeaders

    get fingerprint(): BrowserFingerprintWithHeaders {
        const ctx = this.isMobile ? this.fingerprintMobile : this.fingerprintDesktop
        return (ctx ?? this.fingerprintMobile ?? this.fingerprintDesktop) as BrowserFingerprintWithHeaders
    }

    private activeWorkers: number
    private exitedWorkers: number[]
    private browserFactory: Browser = new Browser(this)
    private accounts: Account[]
    private searchManager: SearchManager
    private login = new Login(this)
    public ledger: DailyLedger

    public http!: HttpClient

    constructor() {
        this.userData = {
            userName: '',
            geoLocale: 'US',
            langCode: 'en',
            timezoneOffset: '60',
            initialPoints: 0,
            currentPoints: 0,
            gainedPoints: 0
        }
        this.accountLocale = resolveAccountLocale({ langCode: 'en', geoLocale: 'US' })
        this.logger = new Logger(this)
        this.accounts = []
        this.cookies = { mobile: [], desktop: [] }
        this.utils = new Utils()
        this.searchManager = new SearchManager(this)
        this.browser = {
            func: new BrowserFunc(this),
            utils: new BrowserUtils(this),
            react: new ReactFunc(this)
        }
        this.config = loadConfig()
        this.ledger = new DailyLedger(this.config.sessionPath)
        this.activeWorkers = this.config.clusters
        this.exitedWorkers = []
    }

    /** Categories (per account, per Rewards day) that this config can complete. */
    private plannedCategories(): string[] {
        const { workers, ensureStreakProtection, activities } = this.config
        const cats: string[] = []
        if (ensureStreakProtection) cats.push('streakProtection')
        if (workers.doPunchCards) cats.push('punchCardsMobile', 'punchCardsDesktop')
        if (workers.doActivateSearchPerk) cats.push('activateSearchPerk')
        if (workers.doVisualSearch) cats.push('visualSearch')
        if (workers.doDailySet) cats.push('dailySet')
        if (workers.doMorePromotions) cats.push('morePromotions')
        if (workers.doExtraOffers && activities.urlReward && !this.config.extraOffersDryRun) cats.push('extraOffers')
        if (workers.doDesktopAppQuests) cats.push('desktopAppQuests')
        if (workers.doDailyCheckIn) cats.push('dailyCheckIn')
        if (workers.doAppPromotions) cats.push('appPromotions')
        if (workers.doReadToEarn) cats.push('readToEarn')
        if (workers.doMobileSearch) cats.push('mobileSearch')
        if (workers.doDesktopSearch) cats.push('desktopSearch')
        if (workers.doBonusSearches && this.config.searchSettings.maxBonusSearches > 0) cats.push('bonusSearch')
        if (workers.doClaimBonusPoints) cats.push('claimBonusPoints')
        return cats
    }

    get isMobile(): boolean {
        return getCurrentContext().isMobile
    }

    get currentAccountEmail(): string | null {
        return getCurrentContext().account?.email || null
    }

    async refreshCurrentRewardsContext(reason: string): Promise<boolean> {
        const context = getCurrentContext()
        const account = context.account
        let page = context.isMobile ? this.mainMobilePage : this.mainDesktopPage
        let recoverySession: BrowserSession | null = null
        let refreshSucceeded = false

        if (!account?.email) {
            this.logger.debug(
                this.isMobile,
                'CONTEXT-REFRESH',
                `Cannot refresh rewards context | reason=${reason} | account=unavailable`
            )
            return false
        }

        try {
            this.logger.warn(
                this.isMobile,
                'CONTEXT-REFRESH',
                `Refreshing rewards browser context after request failure | reason=${reason}`
            )

            if (!page || page.isClosed()) {
                recoverySession = await this.browserFactory.createBrowser(account)
                page = await recoverySession.context.newPage()
                if (context.isMobile) {
                    this.mainMobilePage = page
                    this.fingerprintMobile = recoverySession.fingerprint
                } else {
                    this.mainDesktopPage = page
                    this.fingerprintDesktop = recoverySession.fingerprint
                }

                await this.login.login(page, account)
            } else {
                this.nextActions = {}
                this.nextRouterStateTree = ''
                this.reactSnapshot = null
                await this.browser.func.synchronizeActiveBrowserCookies('CONTEXT-REFRESH-COOKIE-SEED', true)
                try {
                    await this.browser.func.bootstrap(page)
                } catch {
                    await this.login.login(page, account)
                }
            }

            await this.browser.func.checkpointActiveSession('CONTEXT-REFRESH')

            const refreshedCookies = await page.context().cookies()
            this.logger.info(
                this.isMobile,
                'CONTEXT-REFRESH',
                `Rewards context refreshed successfully | cookies=${refreshedCookies.length}`,
                'green'
            )
            refreshSucceeded = true
            return true
        } catch (error) {
            this.logger.error(
                this.isMobile,
                'CONTEXT-REFRESH',
                `Rewards context refresh failed | reason=${reason} | message=${error instanceof Error ? error.message : String(error)}`
            )
            return false
        } finally {
            if (recoverySession) {
                await this.browser.func.closeBrowser(recoverySession.context, account.email, refreshSucceeded)
            }
        }
    }

    async initialize(): Promise<void> {
        this.accounts = loadAccounts()
        this.warnExperimental()
    }

    private warnExperimental(): void {
        const exp = this.config.experimental
        const searchFeatures = [exp.apiSearch && 'apiSearch', exp.apiSearchOnBing && 'apiSearchOnBing'].filter(
            Boolean
        ) as string[]

        if (searchFeatures.length) {
            this.logger.warn(
                'main',
                'EXPERIMENTAL',
                `${searchFeatures.join(' + ')} enabled - these perform searches over HTTP with no real browser. ` +
                    `This path is EXPERIMENTAL and UNSAFE and may get your account flagged or banned. ` +
                    `Disable it under config.experimental if you are unsure.`,
                'redBright'
            )
        }

        if (exp.edgeBrowsing) {
            this.logger.warn(
                'main',
                'EXPERIMENTAL',
                'edgeBrowsing enabled - the Edge browsing activity will be reported over HTTP in the background. ' +
                    'This integration is experimental; disable it under config.experimental if it behaves unexpectedly.'
            )
        }
    }

    async run(): Promise<void> {
        const totalAccounts = this.accounts.length
        const runStartTime = Date.now()

        if (!this.ledger.isHealthy()) {
            this.logger.error(
                'main',
                'LEDGER',
                `run-ledger.json is corrupt (${this.ledger.getCorruptReason() ?? 'unknown reason'}). ` +
                    `A copy was saved to ${this.ledger.getCorruptBackupPath() ?? '(backup failed)'}. ` +
                    'Refusing to run any account to avoid duplicate or falsely-recorded work - fix or remove the ledger (after keeping the backup) and run again.'
            )
            await flushAllWebhooks()
            process.exitCode = 2
            return
        }

        this.logger.info(
            'main',
            'RUN-START',
            `Starting Microsoft Rewards Script | v${pkg.version} | Accounts: ${totalAccounts} | Clusters: ${this.config.clusters}`
        )
        this.warnSharedOutboundIp()

        if (this.config.clusters > 1) {
            if (cluster.isPrimary) {
                await this.runMaster(runStartTime)
            } else {
                this.runWorker(runStartTime)
            }
        } else {
            await this.runTasks(this.accounts, runStartTime)
        }
    }

    private warnSharedOutboundIp(): void {
        if (this.accounts.length < 2) return
        const groups = new Map<string, number>()
        for (const account of this.accounts) {
            const proxy = account.proxy
            const hasProxy = Boolean(proxy && proxy.url && proxy.url.trim())
            const key = hasProxy
                ? `${proxy.proxyHttp ? 'http' : 'https'}://${proxy.url.trim()}:${proxy.port}`
                : 'direct(no proxy)'
            groups.set(key, (groups.get(key) || 0) + 1)
        }
        const shared = [...groups.entries()].filter(([, count]) => count > 1)
        if (shared.length === 0) return
        const detail = shared.map(([key, count]) => `${key === 'direct(no proxy)' ? '直连（未配置代理）' : key} × ${count}`).join('；')
        this.logger.warn(
            'main',
            'MULTI-ACCOUNT-IP',
            `检测到多个账号共用同一出口 IP：${detail}。同一 IP 并行运行多个 Rewards 账号可能增加账号关联风险；建议为每个账号配置独立代理或错开运行时间。这只是风险提示，不构成防封保证。`
        )
    }

    private logAppLineSummary(stats: AccountStats[]): number {
        const failed = stats.filter(s => s.appLineFailed)
        if (failed.length > 0) {
            this.logger.warn(
                'main',
                'APP-LINE',
                `App 活动线本轮失败或不完整：${failed.length}/${stats.length} 个账号（${failed
                    .map(s => s.email)
                    .join(', ')}）。签到 / App 推广 / Read to Earn 可能被整线跳过，请检查 token 或 App Dashboard 接口。`
            )
        }
        return failed.length
    }

    private async runMaster(runStartTime: number): Promise<void> {
        void this.logger.info('main', 'CLUSTER-PRIMARY', `Primary process started | PID: ${process.pid}`)

        const rawChunks = this.utils.chunkArray(this.accounts, this.config.clusters)
        const accountChunks = rawChunks.filter(c => c && c.length > 0)
        this.activeWorkers = accountChunks.length

        const allAccountStats: AccountStats[] = []
        let hadWorkerFailure = false

        for (const [chunkIndex, chunk] of accountChunks.entries()) {
            if (chunkIndex > 0) {
                await this.waitBeforeNextAccount(chunk[0]?.email)
            }

            const worker = cluster.fork()
            worker.send?.({ chunk, runStartTime })

            worker.on('message', (msg: { __ipcLog?: IpcLog; __stats?: AccountStats[] }) => {
                if (msg.__stats) {
                    allAccountStats.push(...msg.__stats)
                }

                const log = msg.__ipcLog
                if (log && typeof log.content === 'string') {
                    const { webhook } = this.config
                    const { content, level } = log

                    if (webhook.discord?.enabled && webhook.discord.url) {
                        sendDiscord(webhook.discord.url, content, level)
                    }
                    if (webhook.ntfy?.enabled && webhook.ntfy.url) {
                        sendNtfy(webhook.ntfy, content, level)
                    }
                    if (webhook.telegram?.enabled && webhook.telegram.botToken && webhook.telegram.chatId) {
                        sendTelegram(webhook.telegram, content, level)
                    }
                }
            })
        }

        const onWorkerExit = async (worker: Worker, code?: number, signal?: string): Promise<void> => {
            const { pid } = worker.process

            if (!pid || this.exitedWorkers.includes(pid)) {
                return
            }

            this.exitedWorkers.push(pid)
            this.activeWorkers -= 1

            const failed = (code ?? 0) !== 0 || Boolean(signal)
            if (failed) {
                hadWorkerFailure = true
            }

            this.logger.warn(
                'main',
                'CLUSTER-WORKER-EXIT',
                `Worker ${pid} exit | Code: ${code ?? 'n/a'} | Signal: ${signal ?? 'n/a'} | Active workers: ${this.activeWorkers}`
            )

            if (this.activeWorkers <= 0) {
                const totalCollectedPoints = allAccountStats.reduce((sum, s) => sum + s.collectedPoints, 0)
                const totalInitialPoints = allAccountStats.reduce((sum, s) => sum + s.initialPoints, 0)
                const totalFinalPoints = allAccountStats.reduce((sum, s) => sum + s.finalPoints, 0)
                const totalDurationMinutes = ((Date.now() - runStartTime) / 1000 / 60).toFixed(1)
                const appFailedCount = this.logAppLineSummary(allAccountStats)

                this.logger.info(
                    'main',
                    'RUN-END',
                    `Completed all accounts | accountsProcessed=${allAccountStats.length} | pointsGained=${totalCollectedPoints} | previousBalance=${totalInitialPoints} | currentBalance=${totalFinalPoints} | runtimeMinutes=${totalDurationMinutes} | skipped=${allAccountStats.filter(s => s.skipped).length} | appFailed=${appFailedCount}`,
                    'green'
                )

                await flushAllWebhooks()

                const hasWarningSkip = allAccountStats.some(
                    s =>
                        s.skippedReason === 'bot-warning' ||
                        s.skippedReason === 'bot-warning-cooldown' ||
                        s.skippedReason === 'manual-action'
                )
                process.exit(hadWorkerFailure || hasWarningSkip ? 1 : 0)
            }
        }

        cluster.on('exit', (worker, code, signal) => {
            void onWorkerExit(worker, code ?? undefined, signal ?? undefined)
        })

        cluster.on('disconnect', worker => {
            const pid = worker.process?.pid
            this.logger.warn('main', 'CLUSTER-WORKER-DISCONNECT', `Worker ${pid ?? '?'} disconnected`)
        })
    }

    private runWorker(runStartTimeFromMaster?: number): void {
        void this.logger.info('main', 'CLUSTER-WORKER-START', `Worker spawned | PID: ${process.pid}`)

        process.on('message', async ({ chunk, runStartTime }: { chunk: Account[]; runStartTime: number }) => {
            void this.logger.info(
                'main',
                'CLUSTER-WORKER-TASK',
                `Worker ${process.pid} received ${chunk.length} accounts.`
            )

            try {
                const stats = await this.runTasks(chunk, runStartTime ?? runStartTimeFromMaster ?? Date.now())

                if (process.send) {
                    process.send({ __stats: stats })
                }

                await flushAllWebhooks()
                const hasWarningSkip = stats.some(s => s.skippedReason === 'bot-warning' || s.skippedReason === 'bot-warning-cooldown')
                process.exit(hasWarningSkip ? 2 : 0)
            } catch (error) {
                this.logger.error(
                    'main',
                    'CLUSTER-WORKER-ERROR',
                    `Worker task crash: ${error instanceof Error ? error.message : String(error)}`
                )

                await flushAllWebhooks()
                process.exit(1)
            }
        })
    }

    private async runTasks(accounts: Account[], runStartTime: number): Promise<AccountStats[]> {
        const accountStats: AccountStats[] = []

        for (const [accountIndex, account] of accounts.entries()) {
            if (accountIndex > 0) {
                await this.waitBeforeNextAccount(account.email)
            }

            const accountStartTime = Date.now()
            const accountEmail = account.email
            this.userData.userName = this.utils.getEmailUsername(accountEmail)
            this.userData.timezoneOffset = String(new Date().getTimezoneOffset())

            try {
                const ledgerDate = DailyLedger.todayKey()
                const forceRerun = process.env.RUN_FORCE_RERUN === 'true'
                const triggerSource = process.env.RUN_TRIGGER_SOURCE || 'direct'

                const cachedRegion =
                    account.geoLocale === 'auto' ? loadResolvedRegion(this.config.sessionPath, accountEmail) : undefined
                this.accountLocale = resolveAccountLocale(account, cachedRegion)
                this.userData.langCode = this.accountLocale.language
                this.userData.geoLocale = this.accountLocale.country ?? 'US'

                this.logger.info(
                    'main',
                    'ACCOUNT-START',
                    `Starting account: ${accountEmail} | geoLocale: ${account.geoLocale} | locale: ${this.accountLocale.locale}${
                        cachedRegion ? ` | cachedRegion: ${cachedRegion}` : ''
                    } | trigger: ${triggerSource}${forceRerun ? ' | forced-rerun: true' : ''}`
                )

                this.http = new HttpClient(account.proxy, {
                    'Accept-Language': this.accountLocale.acceptLanguage
                })

                // Persistent bot-warning cooldown: checked BEFORE any login/browser start.
                const warning = this.ledger.getBotWarning(accountEmail)
                if (warning?.active && !this.config.continueOnBotWarning) {
                    const cooldownUntilMs = new Date(warning.cooldownUntil).getTime()
                    if (Number.isFinite(cooldownUntilMs) && Date.now() < cooldownUntilMs) {
                        const durationSeconds = ((Date.now() - accountStartTime) / 1000).toFixed(1)
                        this.logger.warn(
                            'main',
                            'BOT-WARNING',
                            `Account ${accountEmail} is in bot-warning cooldown until ${warning.cooldownUntil} (detected ${warning.detectedAt}). ` +
                                'Skipped before login. This cooldown is a stop-loss measure only: there is no evidence that waiting alone clears the warning or prevents suspension. ' +
                                'To release it manually, call POST /bot-warnings/:email/clear with a note.'
                        )
                        this.logger.warn(
                            'main',
                            'ACCOUNT-SKIP',
                            `Skipped account: ${accountEmail} | reason=bot-warning-cooldown | cooldownUntil=${warning.cooldownUntil} | durationSeconds=${durationSeconds}`
                        )
                        this.ledger.recordRun(accountEmail, ledgerDate, {
                            source: triggerSource,
                            forced: forceRerun,
                            outcome: 'skipped-bot-cooldown'
                        })
                        accountStats.push({
                            email: accountEmail,
                            initialPoints: 0,
                            finalPoints: 0,
                            collectedPoints: 0,
                            duration: parseFloat(durationSeconds),
                            success: false,
                            skipped: true,
                            skippedReason: 'bot-warning-cooldown',
                            error: `Bot warning cooldown active until ${warning.cooldownUntil}`
                        })
                        continue
                    }
                }

                // Idempotency ledger: every category already completed today is skipped;
                // when nothing is left, skip the account entirely without logging in.
                const planned = this.plannedCategories()
                if (!forceRerun && planned.length > 0 && planned.every(cat => this.ledger.isCategoryDone(accountEmail, cat, ledgerDate))) {
                    const durationSeconds = ((Date.now() - accountStartTime) / 1000).toFixed(1)
                    this.logger.info(
                        'main',
                        'ACCOUNT-SKIP',
                        `Skipped account: ${accountEmail} | reason=already-completed-today | date=${ledgerDate} | categories=${planned.length} | use POST /start {"forceRerun":true} for a forced rerun (audited)`
                    )
                    this.ledger.recordRun(accountEmail, ledgerDate, {
                        source: triggerSource,
                        forced: forceRerun,
                        outcome: 'skipped-already-complete'
                    })
                    accountStats.push({
                        email: accountEmail,
                        initialPoints: 0,
                        finalPoints: 0,
                        collectedPoints: 0,
                        duration: parseFloat(durationSeconds),
                        success: true,
                        skipped: true,
                        skippedReason: 'already-completed-today'
                    })
                    continue
                }
                this.ledger.recordRun(accountEmail, ledgerDate, { source: triggerSource, forced: forceRerun })

                let manualActionMessage: string | null = null
                const result: AccountRunResult | undefined = await this.Main(account).catch(error => {
                    const message = error instanceof Error ? error.message : String(error)
                    if (isManualActionError(error)) {
                        manualActionMessage = message
                        this.logger.warn(
                            'main',
                            'ACCOUNT-MANUAL-ACTION',
                            `Skipped account: ${accountEmail} | reason=manual-action | 登录需要人工处理（验证码、账号锁定或异常验证），本轮不会自动重试：${message}`
                        )
                    } else {
                        void this.logger.error(true, 'FLOW', `Mobile flow failed for ${accountEmail}: ${message}`)
                    }
                    return undefined
                })

                const durationSeconds = ((Date.now() - accountStartTime) / 1000).toFixed(1)

                if (result) {
                    const collectedPoints = result.collectedPoints ?? 0
                    const accountInitialPoints = result.initialPoints ?? 0
                    const accountFinalPoints = accountInitialPoints + collectedPoints

                    if (result.skippedForBotWarning) {
                        accountStats.push({
                            email: accountEmail,
                            initialPoints: accountInitialPoints,
                            finalPoints: accountInitialPoints,
                            collectedPoints: 0,
                            duration: parseFloat(durationSeconds),
                            success: false,
                            skipped: true,
                            skippedReason: 'bot-warning',
                            error: 'Microsoft bot-score warning detected'
                        })

                        this.logger.warn(
                            'main',
                            'ACCOUNT-SKIP',
                            `Skipped account: ${accountEmail} | reason=Fraud_UserWarning_BotScore_UX | durationSeconds=${durationSeconds}`
                        )
                    } else {
                        accountStats.push({
                            email: accountEmail,
                            initialPoints: accountInitialPoints,
                            finalPoints: accountFinalPoints,
                            collectedPoints: collectedPoints,
                            duration: parseFloat(durationSeconds),
                            success: true,
                            appLineFailed: result.appLineFailed === true
                        })

                        this.logger.info(
                            'main',
                            'ACCOUNT-END',
                            `Completed account: ${accountEmail} | pointsGained=${collectedPoints} | previousBalance=${accountInitialPoints} | currentBalance=${accountFinalPoints} | durationSeconds=${durationSeconds}`,
                            'green'
                        )
                    }
                } else if (manualActionMessage) {
                    const manualError = `Manual action required: ${manualActionMessage}`
                    this.logger.warn('main', 'ACCOUNT-ERROR', `${accountEmail}: ${manualError}`)
                    accountStats.push({
                        email: accountEmail,
                        initialPoints: 0,
                        finalPoints: 0,
                        collectedPoints: 0,
                        duration: parseFloat(durationSeconds),
                        success: false,
                        skipped: true,
                        skippedReason: 'manual-action',
                        error: manualError
                    })
                } else {
                    accountStats.push({
                        email: accountEmail,
                        initialPoints: 0,
                        finalPoints: 0,
                        collectedPoints: 0,
                        duration: parseFloat(durationSeconds),
                        success: false,
                        error: 'Flow failed'
                    })
                }
            } catch (error) {
                const durationSeconds = ((Date.now() - accountStartTime) / 1000).toFixed(1)
                this.logger.error(
                    'main',
                    'ACCOUNT-ERROR',
                    `${accountEmail}: ${error instanceof Error ? error.message : String(error)}`
                )

                accountStats.push({
                    email: accountEmail,
                    initialPoints: 0,
                    finalPoints: 0,
                    collectedPoints: 0,
                    duration: parseFloat(durationSeconds),
                    success: false,
                    error: error instanceof Error ? error.message : String(error)
                })
            }
        }

        if (this.config.clusters <= 1 && cluster.isPrimary) {
            const totalCollectedPoints = accountStats.reduce((sum, s) => sum + s.collectedPoints, 0)
            const totalInitialPoints = accountStats.reduce((sum, s) => sum + s.initialPoints, 0)
            const totalFinalPoints = accountStats.reduce((sum, s) => sum + s.finalPoints, 0)
            const totalDurationMinutes = ((Date.now() - runStartTime) / 1000 / 60).toFixed(1)
            const appFailedCount = this.logAppLineSummary(accountStats)

            this.logger.info(
                'main',
                'RUN-END',
                `Completed all accounts | accountsProcessed=${accountStats.length} | pointsGained=${totalCollectedPoints} | previousBalance=${totalInitialPoints} | currentBalance=${totalFinalPoints} | runtimeMinutes=${totalDurationMinutes} | skipped=${accountStats.filter(s => s.skipped).length} | appFailed=${appFailedCount}`,
                'green'
            )

            await flushAllWebhooks()
            const hasWarningSkip = accountStats.some(
                s =>
                    s.skippedReason === 'bot-warning' ||
                    s.skippedReason === 'bot-warning-cooldown' ||
                    s.skippedReason === 'manual-action'
            )
            process.exit(hasWarningSkip ? 2 : 0)
        }

        return accountStats
    }

    private async waitBeforeNextAccount(nextEmail?: string): Promise<void> {
        const { min, max } = this.config.accountDelay
        const minMs = typeof min === 'number' ? min : this.utils.stringToNumber(min)
        const maxMs = typeof max === 'number' ? max : this.utils.stringToNumber(max)

        if (minMs < 0 || maxMs < 0 || maxMs < minMs) {
            throw new Error('accountDelay must use non-negative values with max greater than or equal to min')
        }

        const delayMs = this.utils.randomNumber(Math.ceil(minMs), Math.floor(maxMs))
        this.logger.info(
            'main',
            'ACCOUNT-DELAY',
            `Waiting ${(delayMs / 1000).toFixed(1)} seconds before starting the next account${
                nextEmail ? ` (${nextEmail})` : ''
            }`
        )
        await this.utils.wait(delayMs)
    }

    async createDesktopSession(account: Account): Promise<BrowserSession> {
        const session = await this.browserFactory.createBrowser(account)
        this.mainDesktopPage = await session.context.newPage()
        this.fingerprintDesktop = session.fingerprint

        this.logger.info(this.isMobile, 'BROWSER', `Desktop Browser started | ${account.email}`)

        await this.login.login(this.mainDesktopPage, account)
        await this.browser.func.checkpointActiveSession('LOGIN-CHECKPOINT')
        this.cookies.desktop = await session.context.cookies()

        return session
    }

    async Main(account: Account): Promise<AccountRunResult> {
        const accountEmail = account.email
        this.logger.info('main', 'FLOW', `Starting session for ${accountEmail}`)

        const ledgerDate = DailyLedger.todayKey()
        const forceRerun = process.env.RUN_FORCE_RERUN === 'true'
        const done = (category: string): boolean =>
            !forceRerun && this.ledger.isCategoryDone(accountEmail, category, ledgerDate)
        const mark = (category: string, meta: { points?: number } = {}): void =>
            this.ledger.markCategory(accountEmail, category, ledgerDate, meta)
        // Only a confirmed success may mark a category complete for the day.
        const markIfConfirmed = (category: string, ok: boolean, meta: { points?: number } = {}): void => {
            if (ok) mark(category, meta)
            else
                this.logger.info(
                    this.isMobile,
                    'LEDGER',
                    `Not marking "${category}" complete - result was not confirmed (failed / zero points / dry-run / unconfirmed); it will be retried on the next trigger | account=${accountEmail}`
                )
        }

        this.accessToken = ''
        this.cookies = { mobile: [], desktop: [] }
        this.fingerprintMobile = undefined
        this.fingerprintDesktop = undefined
        this.reactSnapshot = null
        this.reactSnapshots = { mobile: null, desktop: null }
        this.searchTopicsCache = null

        const apiSearch = this.config.experimental.apiSearch
        const apiSearchOnBing = this.config.experimental.apiSearchOnBing
        const fullApi = apiSearch && (apiSearchOnBing || !this.config.activities.searchOnBing)
        const needsAppActivities =
            this.config.workers.doDailyCheckIn ||
            this.config.workers.doAppPromotions ||
            this.config.workers.doReadToEarn
        const needsAppAccessToken = this.config.experimental.edgeBrowsing || needsAppActivities

        let mobileSession: BrowserSession | null = null
        let desktopSession: BrowserSession | null = null
        const appLine = { failed: false, reason: '' }
        const markAppLineFailed = (reason: string): void => {
            appLine.failed = true
            if (!appLine.reason) appLine.reason = reason
        }
        const edgeBrowsingController = new AbortController()
        let edgeBrowsingTask: Promise<void> | null = null
        let edgeBrowsingFinished = false

        const closeMobileSession = async (): Promise<void> => {
            const session = mobileSession
            if (!session) return
            mobileSession = null

            await executionContext.run({ isMobile: true, account }, async () => {
                await this.browser.func.checkpointActiveSession('PRE-BROWSER-CLOSE')
                await this.browser.func.closeBrowser(session.context, accountEmail)
            })
        }

        const closeDesktopSession = async (): Promise<void> => {
            const session = desktopSession
            if (!session) return
            desktopSession = null

            await executionContext.run({ isMobile: false, account }, async () => {
                await this.browser.func.checkpointActiveSession('PRE-BROWSER-CLOSE')
                await this.browser.func.closeBrowser(session.context, accountEmail)
            })
        }

        try {
            return await executionContext.run({ isMobile: true, account }, async () => {
                mobileSession = await this.browserFactory.createBrowser(account)
                const initialContext: BrowserContext = mobileSession.context
                this.mainMobilePage = await initialContext.newPage()

                this.logger.info('main', 'BROWSER', `Mobile Browser started | ${accountEmail}`)

                await this.login.login(this.mainMobilePage, account)

                if (needsAppAccessToken) {
                    try {
                        this.accessToken = await this.login.getAppAccessToken(this.mainMobilePage, accountEmail)
                    } catch (error) {
                        this.logger.error(
                            'main',
                            'FLOW',
                            `Failed to get mobile access token: ${error instanceof Error ? error.message : String(error)}`
                        )
                        this.accessToken = ''
                        if (needsAppActivities) markAppLineFailed('access-token-failed')
                    }
                }
                if (needsAppActivities && needsAppAccessToken && !this.accessToken) {
                    markAppLineFailed('access-token-unavailable')
                }

                await this.browser.func.checkpointActiveSession('LOGIN-CHECKPOINT')
                this.cookies.mobile = await initialContext.cookies()
                this.fingerprintMobile = mobileSession.fingerprint

                if (fullApi) {
                    await closeMobileSession()
                    this.logger.info(
                        'main',
                        'FLOW',
                        'Mobile login browser closed; continuing with the saved session and HTTP requests'
                    )
                }

                const data: DashboardData = await this.browser.func.getDashboardData()
                const hasBotScoreWarning =
                    Array.isArray(data.dashboard.userWarnings) &&
                    data.dashboard.userWarnings.some(warning => warning?.name === 'Fraud_UserWarning_BotScore_UX')

                if (hasBotScoreWarning) {
                    const availablePoints = data.dashboard.userStatus.availablePoints ?? 0
                    const warningState = this.ledger.recordBotWarning(accountEmail, {
                        days: this.config.botWarningCooldownDays,
                        source: 'dashboard-warning',
                        note: 'Fraud_UserWarning_BotScore_UX'
                    })

                    if (!this.config.continueOnBotWarning) {
                        this.logger.warn(
                            'main',
                            'BOT-WARNING',
                            `Microsoft Rewards reported Fraud_UserWarning_BotScore_UX for ${accountEmail}. ` +
                                `This account will be skipped for safety and persisted in cooldown until ${warningState.cooldownUntil} ` +
                                `(${this.config.botWarningCooldownDays} day(s)). Next runs will skip it before login. ` +
                                'Cooldown is a stop-loss measure only - there is no evidence that waiting alone clears the warning or prevents suspension. ' +
                                'To continue anyway (not recommended), set "continueOnBotWarning": true. ' +
                                'To release the cooldown manually with an audit note, call POST /bot-warnings/:email/clear.'
                        )

                        return {
                            initialPoints: availablePoints,
                            collectedPoints: 0,
                            skippedForBotWarning: true
                        }
                    }

                    this.logger.warn(
                        'main',
                        'BOT-WARNING',
                        `Microsoft Rewards reported Fraud_UserWarning_BotScore_UX for ${accountEmail}, but "continueOnBotWarning": true is set - continuing anyway (not recommended). ` +
                            `Warning state was recorded (cooldown until ${warningState.cooldownUntil} if re-enabled). This is a stop-loss record only; it does not guarantee account safety.`
                    )
                }

                const profileCountry = normalizeCountry(data.dashboard.userProfile.attributes.country)

                if (account.geoLocale === 'auto') {
                    if (profileCountry) {
                        saveResolvedRegion(this.config.sessionPath, accountEmail, profileCountry)
                    } else {
                        this.logger.warn(
                            'main',
                            'GEO-LOCALE',
                            `Microsoft profile returned an invalid country; retaining ${
                                this.accountLocale.country ?? 'US fallback'
                            }`
                        )
                    }
                }

                this.accountLocale = resolveAccountLocale(account, profileCountry ?? this.accountLocale.country)
                this.userData.langCode = this.accountLocale.language
                this.userData.geoLocale = this.accountLocale.country ?? 'US'
                this.http.setDefaultHeaders({
                    'Accept-Language': this.accountLocale.acceptLanguage
                })

                let appData: AppDashboardData | null = null

                if (this.accessToken && needsAppActivities) {
                    try {
                        appData = await this.browser.func.getAppDashboardData()
                    } catch (error) {
                        this.logger.warn(
                            'main',
                            'LOGIN-APP',
                            `App dashboard unavailable - app activities will be skipped this run | message=${error instanceof Error ? error.message : String(error)}`
                        )
                        this.accessToken = ''
                        markAppLineFailed('app-dashboard-unavailable')
                    }
                }

                this.userData.initialPoints = data.dashboard.userStatus.availablePoints
                this.userData.currentPoints = data.dashboard.userStatus.availablePoints
                const initialPoints = this.userData.initialPoints ?? 0

                const browserEarnable = await this.browser.func.getBrowserEarnablePoints(data)
                let appEarnable: AppEarnablePoints | null = null

                if (this.accessToken && needsAppActivities) {
                    try {
                        appEarnable = await this.browser.func.getAppEarnablePoints()
                    } catch (error) {
                        this.logger.warn(
                            'main',
                            'LOGIN-APP',
                            `App earnable-points lookup failed - app activities will be skipped this run | message=${error instanceof Error ? error.message : String(error)}`
                        )
                        this.accessToken = ''
                        appData = null
                        markAppLineFailed('app-earnable-lookup-failed')
                    }
                }

                const appAvailable = Boolean(this.accessToken && appData)
                if (needsAppActivities && !appAvailable) {
                    markAppLineFailed(this.accessToken ? 'app-dashboard-unavailable' : 'access-token-unavailable')
                }

                this.logger.info(
                    'main',
                    'POINTS',
                    `Earnable today | Mobile: ${browserEarnable.mobileSearchPoints} | Browser: ${
                        browserEarnable.desktopSearchPoints
                    } | App: ${appEarnable?.totalEarnablePoints ?? 0} | ${accountEmail} | locale: ${this.accountLocale.locale}`
                )

                const parallel = this.config.searchSettings.parallelSearching
                const doBonus = this.config.workers.doBonusSearches
                const doVisualSearch = this.config.workers.doVisualSearch

                let mobilePoints = 0
                let desktopPoints = 0
                let bonusPoints = 0
                let mobileResult: SearchRunOutcome | null = null
                let desktopResult: SearchRunOutcome | null = null
                let bonusResult: BonusSearchOutcome | null = null
                let plannedMobileRemaining: number | null = null
                let plannedDesktopRemaining: number | null = null

                if (this.config.experimental.edgeBrowsing) {
                    edgeBrowsingTask = this.activities
                        .doEdgeBrowsing(data, edgeBrowsingController.signal)
                        .catch(error => {
                            this.logger.error(
                                this.isMobile,
                                'EDGE-BROWSING',
                                `Unexpected background task failure | message=${
                                    error instanceof Error ? error.message : String(error)
                                }`
                            )
                        })
                        .finally(() => {
                            edgeBrowsingFinished = true
                        })
                }

                // Ledger-aware pending flags (per account, Rewards day, category).
                const pendingMobileSearch = this.config.workers.doMobileSearch && !done('mobileSearch')
                const pendingDesktopSearch = this.config.workers.doDesktopSearch && !done('desktopSearch')
                const pendingBonusSearch = doBonus && !done('bonusSearch')
                const pendingPunchMobile = this.config.workers.doPunchCards && !done('punchCardsMobile')
                const pendingPunchDesktop = this.config.workers.doPunchCards && !done('punchCardsDesktop')
                const pendingVisualSearch = doVisualSearch && !done('visualSearch')
                // Tracks whether a search actually ran this run (not just "plan says none needed").
                let ranMobileSearch = false
                let ranDesktopSearch = false
                let ranBonusSearch = false

                if (fullApi) {
                    if (this.config.ensureStreakProtection && !done('streakProtection')) {
                        markIfConfirmed('streakProtection', await this.activities.doEnsureStreakProtection())
                    }
                    if (pendingPunchMobile) {
                        markIfConfirmed('punchCardsMobile', await this.activities.doPunchCardsMobile(data))
                    }
                    if (this.config.workers.doActivateSearchPerk && !done('activateSearchPerk')) {
                        markIfConfirmed('activateSearchPerk', await this.activities.doActivateSearchPerk(data))
                    }

                    const plan = await this.searchManager.getSearchPoints()
                    plannedMobileRemaining = plan.mobileMissing
                    plannedDesktopRemaining = plan.desktopMissing
                    const doMobileSearch = plan.doMobile && pendingMobileSearch
                    const doDesktopSearch = plan.doDesktop && pendingDesktopSearch
                    const desktopBrowserNeeded = pendingPunchDesktop || pendingVisualSearch

                    if (doDesktopSearch && !desktopBrowserNeeded) {
                        this.cookies.desktop = [...this.cookies.mobile]
                        this.fingerprintDesktop = await this.browserFactory.generateFingerprint(false)
                    }

                    if (desktopBrowserNeeded) {
                        await executionContext.run({ isMobile: false, account }, async () => {
                            desktopSession = await this.createDesktopSession(account)
                            if (pendingPunchDesktop) {
                                markIfConfirmed('punchCardsDesktop', await this.activities.doPunchCardsDesktop())
                            }
                            if (pendingVisualSearch) {
                                const visualPoints = await this.activities.doVisualSearch(data)
                                if (visualPoints > 0) mark('visualSearch', { points: visualPoints })
                                else
                                    this.logger.info(
                                        this.isMobile,
                                        'LEDGER',
                                        `Not marking "visualSearch" complete - pointsGained=${visualPoints}`
                                    )
                            }
                        })
                        await closeDesktopSession()
                    }

                    if (this.config.workers.doDailySet && !done('dailySet')) {
                        markIfConfirmed('dailySet', await this.activities.doDailySet(data))
                    }
                    if (this.config.workers.doMorePromotions && !done('morePromotions')) {
                        markIfConfirmed('morePromotions', await this.activities.doMorePromotions(data))
                    }
                    if (this.config.workers.doExtraOffers && this.config.activities.urlReward && !done('extraOffers')) {
                        markIfConfirmed('extraOffers', await this.activities.doExtraOffers())
                    }
                    if (this.config.workers.doDesktopAppQuests && !done('desktopAppQuests')) {
                        markIfConfirmed('desktopAppQuests', await this.activities.doDesktopAppQuests())
                    }
                    if (appAvailable && this.config.workers.doDailyCheckIn && !done('dailyCheckIn')) {
                        markIfConfirmed('dailyCheckIn', await this.activities.doDailyCheckIn(appEarnable?.checkIn))
                    }
                    if (appAvailable && this.config.workers.doAppPromotions && appData && !done('appPromotions')) {
                        markIfConfirmed('appPromotions', await this.activities.doAppPromotions(appData))
                    }
                    if (appAvailable && this.config.workers.doReadToEarn && !done('readToEarn')) {
                        markIfConfirmed(
                            'readToEarn',
                            await this.activities.doReadToEarn(appEarnable?.readToEarn, appEarnable?.readToEarnOfferId)
                        )
                    }

                    if (doMobileSearch) {
                        ranMobileSearch = true
                        mobileResult = await this.searchManager.searchMobile(account)
                        mobilePoints = mobileResult.pointsGained
                    }
                    if (pendingBonusSearch) {
                        ranBonusSearch = true
                        bonusResult = await this.searchManager.bonusMobile(account)
                        bonusPoints = bonusResult.pointsGained
                    }
                    if (doDesktopSearch) {
                        ranDesktopSearch = true
                        desktopResult = await this.searchManager.searchDesktop(account)
                        desktopPoints = desktopResult.pointsGained
                    }
                } else {
                    if (this.config.ensureStreakProtection && !done('streakProtection')) {
                        markIfConfirmed('streakProtection', await this.activities.doEnsureStreakProtection())
                    }
                    if (this.config.workers.doDailySet && !done('dailySet')) {
                        markIfConfirmed('dailySet', await this.activities.doDailySet(data))
                    }
                    if (this.config.workers.doActivateSearchPerk && !done('activateSearchPerk')) {
                        markIfConfirmed('activateSearchPerk', await this.activities.doActivateSearchPerk(data))
                    }
                    if (this.config.workers.doMorePromotions && !done('morePromotions')) {
                        markIfConfirmed('morePromotions', await this.activities.doMorePromotions(data))
                    }
                    if (this.config.workers.doExtraOffers && this.config.activities.urlReward && !done('extraOffers')) {
                        markIfConfirmed('extraOffers', await this.activities.doExtraOffers())
                    }
                    if (this.config.workers.doDesktopAppQuests && !done('desktopAppQuests')) {
                        markIfConfirmed('desktopAppQuests', await this.activities.doDesktopAppQuests())
                    }
                    if (appAvailable && this.config.workers.doDailyCheckIn && !done('dailyCheckIn')) {
                        markIfConfirmed('dailyCheckIn', await this.activities.doDailyCheckIn(appEarnable?.checkIn))
                    }
                    if (appAvailable && this.config.workers.doAppPromotions && appData && !done('appPromotions')) {
                        markIfConfirmed('appPromotions', await this.activities.doAppPromotions(appData))
                    }
                    if (appAvailable && this.config.workers.doReadToEarn && !done('readToEarn')) {
                        markIfConfirmed(
                            'readToEarn',
                            await this.activities.doReadToEarn(appEarnable?.readToEarn, appEarnable?.readToEarnOfferId)
                        )
                    }
                    if (pendingPunchMobile) {
                        markIfConfirmed('punchCardsMobile', await this.activities.doPunchCardsMobile(data))
                    }

                    const plan = await this.searchManager.getSearchPoints()
                    plannedMobileRemaining = plan.mobileMissing
                    plannedDesktopRemaining = plan.desktopMissing
                    const doMobileSearch = plan.doMobile && pendingMobileSearch
                    const doDesktopSearch = plan.doDesktop && pendingDesktopSearch

                    const desktopBrowserNeeded =
                        pendingPunchDesktop || pendingVisualSearch || (doDesktopSearch && !apiSearch)

                    if (apiSearch && doDesktopSearch && !desktopBrowserNeeded) {
                        this.cookies.desktop = [...this.cookies.mobile]
                        this.fingerprintDesktop = await this.browserFactory.generateFingerprint(false)
                    }

                    if (parallel && !apiSearch && doMobileSearch && doDesktopSearch) {
                        await executionContext.run({ isMobile: false, account }, async () => {
                            desktopSession = await this.createDesktopSession(account)
                            if (pendingPunchDesktop) {
                                markIfConfirmed('punchCardsDesktop', await this.activities.doPunchCardsDesktop())
                            }
                            if (pendingVisualSearch) {
                                const visualPoints = await this.activities.doVisualSearch(data)
                                if (visualPoints > 0) mark('visualSearch', { points: visualPoints })
                                else
                                    this.logger.info(
                                        this.isMobile,
                                        'LEDGER',
                                        `Not marking "visualSearch" complete - pointsGained=${visualPoints}`
                                    )
                            }
                        })

                        const mobileWork = async (): Promise<[SearchRunOutcome, BonusSearchOutcome | null]> => {
                            try {
                                ranMobileSearch = true
                                const searchResult = await this.searchManager.searchMobile(account)
                                let bonusRes: BonusSearchOutcome | null = null
                                if (pendingBonusSearch) {
                                    ranBonusSearch = true
                                    bonusRes = await this.searchManager.bonusMobile(account)
                                }
                                return [searchResult, bonusRes]
                            } finally {
                                await closeMobileSession()
                            }
                        }
                        const desktopWork = async (): Promise<SearchRunOutcome> => {
                            try {
                                ranDesktopSearch = true
                                return await this.searchManager.searchDesktop(account)
                            } finally {
                                await closeDesktopSession()
                            }
                        }

                        ;[[mobileResult, bonusResult], desktopResult] = await Promise.all([mobileWork(), desktopWork()])
                        mobilePoints = mobileResult.pointsGained
                        desktopPoints = desktopResult.pointsGained
                        bonusPoints = bonusResult?.pointsGained ?? 0
                    } else {
                        if (apiSearch) await closeMobileSession()

                        if (doMobileSearch) {
                            ranMobileSearch = true
                            mobileResult = await this.searchManager.searchMobile(account)
                            mobilePoints = mobileResult.pointsGained
                        }
                        if (pendingBonusSearch) {
                            ranBonusSearch = true
                            bonusResult = await this.searchManager.bonusMobile(account)
                            bonusPoints = bonusResult.pointsGained
                        }

                        if (!apiSearch) await closeMobileSession()

                        if (desktopBrowserNeeded) {
                            await executionContext.run({ isMobile: false, account }, async () => {
                                desktopSession = await this.createDesktopSession(account)

                                if (pendingPunchDesktop) {
                                    markIfConfirmed('punchCardsDesktop', await this.activities.doPunchCardsDesktop())
                                }
                                if (pendingVisualSearch) {
                                    const visualPoints = await this.activities.doVisualSearch(data)
                                    if (visualPoints > 0) mark('visualSearch', { points: visualPoints })
                                    else
                                        this.logger.info(
                                            this.isMobile,
                                            'LEDGER',
                                            `Not marking "visualSearch" complete - pointsGained=${visualPoints}`
                                        )
                                }
                                if (doDesktopSearch && !apiSearch) {
                                    ranDesktopSearch = true
                                    desktopResult = await this.searchManager.searchDesktop(account)
                                    desktopPoints = desktopResult.pointsGained
                                }
                            })
                            await closeDesktopSession()
                        }

                        if (doDesktopSearch && apiSearch) {
                            ranDesktopSearch = true
                            desktopResult = await this.searchManager.searchDesktop(account)
                            desktopPoints = desktopResult.pointsGained
                        }
                    }
                }

                // Search categories need a confirmed quota (0 remaining). Partial progress,
                // failed re-checks and "plan says skip" without a 0 quota stay pending.
                const finalizeSearchCategory = (
                    category: string,
                    pending: boolean,
                    workerEnabled: boolean,
                    ran: boolean,
                    result: SearchRunOutcome | null,
                    plannedRemaining: number | null
                ): void => {
                    if (!pending) return
                    const decision = decideSearchLedger({ pending, workerEnabled, ran, result, plannedRemaining })
                    if (decision.mark) {
                        mark(category, { points: decision.points ?? 0 })
                        this.logger.info(
                            this.isMobile,
                            'LEDGER',
                            `Marked "${category}" complete | reason=${decision.reason} | points=${decision.points ?? 0}`
                        )
                    } else {
                        this.logger.info(
                            this.isMobile,
                            'LEDGER',
                            `Not marking "${category}" complete | ran=${ran} | reason=${decision.reason} | points=${
                                result?.pointsGained ?? 0
                            }`
                        )
                    }
                }

                finalizeSearchCategory(
                    'mobileSearch',
                    pendingMobileSearch,
                    this.config.workers.doMobileSearch,
                    ranMobileSearch,
                    mobileResult,
                    plannedMobileRemaining
                )
                finalizeSearchCategory(
                    'desktopSearch',
                    pendingDesktopSearch,
                    this.config.workers.doDesktopSearch,
                    ranDesktopSearch,
                    desktopResult,
                    plannedDesktopRemaining
                )
                if (pendingBonusSearch) {
                    const decision = decideBonusLedger(pendingBonusSearch, bonusResult)
                    if (decision.mark) {
                        mark('bonusSearch', { points: decision.points ?? 0 })
                        this.logger.info(
                            this.isMobile,
                            'LEDGER',
                            `Marked "bonusSearch" complete | reason=${decision.reason} | points=${decision.points ?? 0}`
                        )
                    } else {
                        this.logger.info(
                            this.isMobile,
                            'LEDGER',
                            `Not marking "bonusSearch" complete | ran=${ranBonusSearch} | reason=${decision.reason} | points=${
                                bonusResult?.pointsGained ?? bonusPoints
                            }`
                        )
                    }
                }

                this.logger.info(
                    'main',
                    'SEARCH-MANAGER',
                    `Search summary | mobile=${mobilePoints} | desktop=${desktopPoints} | bonus=${bonusPoints} | total=${
                        mobilePoints + desktopPoints + bonusPoints
                    }`
                )

                if (this.config.workers.doClaimBonusPoints && !done('claimBonusPoints')) {
                    markIfConfirmed('claimBonusPoints', await this.activities.doClaimBonusPoints())
                }

                if (edgeBrowsingTask) {
                    if (!edgeBrowsingFinished) {
                        this.logger.info(
                            this.isMobile,
                            'EDGE-BROWSING',
                            'Foreground activities finished; waiting for the background Edge browsing activity'
                        )
                    }
                    await edgeBrowsingTask
                    edgeBrowsingTask = null
                }

                const finalPoints = await this.browser.func.getCurrentPoints()
                const collectedPoints = finalPoints - initialPoints

                this.logger.info(
                    'main',
                    'FLOW',
                    `Points collected | pointsGained=${collectedPoints} | currentBalance=${finalPoints} | account=${accountEmail}`
                )

                if (needsAppActivities) {
                    const appLineSummary = `account=${accountEmail} | status=${appLine.failed ? 'FAILED' : 'OK'}${
                        appLine.reason ? ` | reason=${appLine.reason}` : ''
                    } | token=${this.accessToken ? 'ok' : 'missing'} | dashboard=${appData ? 'ok' : 'missing'} | earnable=${
                        appEarnable ? 'ok' : 'missing'
                    }`
                    if (appLine.failed) {
                        this.logger.warn(
                            'main',
                            'APP-LINE',
                            `App activities skipped or incomplete this run | ${appLineSummary}`
                        )
                    } else {
                        this.logger.info('main', 'APP-LINE', `App activities available | ${appLineSummary}`)
                    }
                }

                return {
                    initialPoints,
                    collectedPoints: collectedPoints || 0,
                    appLineFailed: needsAppActivities && appLine.failed
                }
            })
        } finally {
            if (edgeBrowsingTask) {
                edgeBrowsingController.abort()
                await edgeBrowsingTask
                edgeBrowsingTask = null
            }

            if (mobileSession) {
                try {
                    await closeMobileSession()
                } catch (error) {
                    this.logger.debug(
                        'main',
                        'CLEANUP',
                        `Mobile context close failed | ${error instanceof Error ? error.message : String(error)}`
                    )
                }
            }

            if (desktopSession) {
                try {
                    await closeDesktopSession()
                } catch (error) {
                    this.logger.debug(
                        'main',
                        'CLEANUP',
                        `Desktop context close failed | ${error instanceof Error ? error.message : String(error)}`
                    )
                }
            }
        }
    }
}

export { executionContext }

async function main(): Promise<void> {
    checkNodeVersion()
    const rewardsBot = new MicrosoftRewardsBot()

    process.on('beforeExit', () => {
        void flushAllWebhooks()
    })
    process.on('SIGINT', async () => {
        rewardsBot.logger.warn('main', 'PROCESS', 'SIGINT received, flushing and exiting...')
        await flushAllWebhooks()
        process.exit(130)
    })
    process.on('SIGTERM', async () => {
        rewardsBot.logger.warn('main', 'PROCESS', 'SIGTERM received, flushing and exiting...')
        await flushAllWebhooks()
        process.exit(143)
    })
    process.on('uncaughtException', async error => {
        if (isBrowserClosedError(error)) {
            rewardsBot.logger.debug(
                'main',
                'UNCAUGHT-EXCEPTION',
                `Ignoring benign browser-closed error during teardown | ${error instanceof Error ? error.message : String(error)}`
            )
            return
        }
        rewardsBot.logger.error('main', 'UNCAUGHT-EXCEPTION', error)
        await flushAllWebhooks()
        process.exit(1)
    })
    process.on('unhandledRejection', async reason => {
        if (isBrowserClosedError(reason)) {
            rewardsBot.logger.debug(
                'main',
                'UNHANDLED-REJECTION',
                `Ignoring benign browser-closed rejection during teardown | ${reason instanceof Error ? reason.message : String(reason)}`
            )
            return
        }
        rewardsBot.logger.error('main', 'UNHANDLED-REJECTION', reason as Error)
        await flushAllWebhooks()
        process.exit(1)
    })

    try {
        await rewardsBot.initialize()
        await rewardsBot.run()
    } catch (error) {
        rewardsBot.logger.error('main', 'MAIN-ERROR', error as Error)
        await flushAllWebhooks()
        process.exitCode = 1
    }
}

main().catch(async error => {
    const tmpBot = new MicrosoftRewardsBot()
    tmpBot.logger.error('main', 'MAIN-ERROR', error as Error)
    await flushAllWebhooks()
    process.exit(1)
})
