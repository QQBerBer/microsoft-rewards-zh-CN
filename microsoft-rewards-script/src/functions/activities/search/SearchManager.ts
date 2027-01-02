import { MicrosoftRewardsBot, executionContext } from '../../../index'
import type { Account } from '../../../interface/Account'
import { URLs } from '../../../constants/urls'
import { SearchProgress, type SearchQuota } from './SearchProgress'
import type { BonusSearchOutcome, SearchRunOutcome } from '../../../util/ActivityConfirmation'

interface SearchPlan {
    doMobile: boolean
    doDesktop: boolean
    mobileMissing: number
    desktopMissing: number
}

export class SearchManager {
    private readonly progress: SearchProgress

    constructor(private bot: MicrosoftRewardsBot) {
        this.progress = new SearchProgress(bot)
    }

    async getSearchPoints(): Promise<SearchPlan> {
        const counters = await this.progress.getCounters()
        const quotas = this.progress.calculateQuotas(counters)
        const mobileMissing = quotas.mobile.remaining
        const desktopQuota = this.combineQuotas(quotas.desktop, quotas.edge)
        const desktopMissing = desktopQuota.remaining

        const doMobile = this.bot.config.workers.doMobileSearch && mobileMissing > 0
        const doDesktop = this.bot.config.workers.doDesktopSearch && desktopMissing > 0

        this.bot.logger.info(
            'main',
            'SEARCH-MANAGER',
            `Mobile: ${this.describeQuota(this.bot.config.workers.doMobileSearch, quotas.mobile)}` +
                ` | Desktop: ${this.describeQuota(this.bot.config.workers.doDesktopSearch, desktopQuota)}` +
                `${quotas.edge.max > 0 ? ` | Edge: ${quotas.edge.earned}/${quotas.edge.max}` : ''}`
        )

        return { doMobile, doDesktop, mobileMissing, desktopMissing }
    }

    private combineQuotas(...quotas: SearchQuota[]): SearchQuota {
        return quotas.reduce(
            (total, quota) => ({
                earned: total.earned + quota.earned,
                max: total.max + quota.max,
                remaining: total.remaining + quota.remaining
            }),
            { earned: 0, max: 0, remaining: 0 }
        )
    }

    private describeQuota(enabled: boolean, quota: SearchQuota): string {
        if (!enabled) return `skip (disabled, ${quota.earned}/${quota.max})`
        if (quota.remaining <= 0) return `skip (complete, ${quota.earned}/${quota.max})`
        return `run (${quota.earned}/${quota.max}, missing ${quota.remaining})`
    }

    searchMobile(account: Account): Promise<SearchRunOutcome> {
        return this.search(account, true)
    }

    searchDesktop(account: Account): Promise<SearchRunOutcome> {
        return this.search(account, false)
    }

    private search(account: Account, isMobile: boolean): Promise<SearchRunOutcome> {
        const platform = isMobile ? 'Mobile' : 'Desktop'
        const page = isMobile ? this.bot.mainMobilePage : this.bot.mainDesktopPage

        return executionContext.run({ isMobile, account }, async () => {
            let pointsGained = 0
            try {
                pointsGained = await this.bot.activities.doSearch(page, isMobile)
            } catch (error) {
                this.bot.logger.error(
                    'main',
                    'SEARCH-MANAGER',
                    `${platform} search failed | ${error instanceof Error ? error.message : String(error)}`
                )
                return { pointsGained: 0, remainingPoints: null, confirmed: false }
            }

            // Completion is judged by the dashboard quota, not by "earned > 0":
            // a partial session with points still missing must stay pending.
            let remainingPoints: number | null = null
            try {
                remainingPoints = (await this.progress.getMissing(isMobile)).totalPoints
            } catch (error) {
                this.bot.logger.warn(
                    'main',
                    'SEARCH-MANAGER',
                    `${platform} quota re-check after session failed | ${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
            }

            const confirmed = remainingPoints !== null && remainingPoints <= 0
            this.bot.logger.info(
                'main',
                'SEARCH-MANAGER',
                `${platform} search result | pointsGained=${pointsGained} | remaining=${
                    remainingPoints === null ? 'unknown' : remainingPoints
                } | confirmed=${confirmed}`
            )
            return { pointsGained, remainingPoints, confirmed }
        })
    }

    async bonusMobile(account: Account): Promise<BonusSearchOutcome> {
        this.bot.logger.info('main', 'SEARCH-MANAGER', 'Starting bonus search farming')

        let result: BonusSearchOutcome
        try {
            result = await executionContext.run({ isMobile: true, account }, async () => {
                return await this.bot.activities.doBonusSearches(this.bot.mainMobilePage)
            })
        } catch (error) {
            this.bot.logger.error(
                'main',
                'SEARCH-MANAGER',
                `Bonus search failed | ${error instanceof Error ? error.message : String(error)}`
            )
            result = { pointsGained: 0, outcome: 'failed', reason: 'exception' }
        } finally {
            if (!this.bot.mainMobilePage.isClosed()) {
                await this.bot.mainMobilePage.goto(URLs.bing.origin).catch(() => {})
            }
        }

        this.bot.logger.info(
            'main',
            'SEARCH-MANAGER',
            `Bonus search summary | pointsGained=${result.pointsGained} | outcome=${result.outcome} | reason=${result.reason} | currentBalance=${this.bot.userData.currentPoints}`
        )
        return result
    }
}
