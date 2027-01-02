import type { MicrosoftRewardsBot } from '../index'

import { DailySet } from './activities/rewards/DailySet'
import { MorePromotions } from './activities/rewards/MorePromotions'
import { PunchCards } from './activities/rewards/PunchCards'
import { ExtraOffers } from './activities/rewards/ExtraOffers'

import { DailyCheckIn } from './activities/app/DailyCheckIn'
import { ReadToEarn } from './activities/app/ReadToEarn'
import { AppReward } from './activities/app/AppReward'
import { AppPromotions } from './activities/app/AppPromotions'
import { DesktopAppQuest } from './activities/app/DesktopAppQuest'

import { UrlReward } from './activities/api/UrlReward'
import { ClaimBonusPoints } from './activities/api/ClaimBonusPoints'
import { EnsureStreakProtection } from './activities/api/EnsureStreakProtection'
import { ClaimReward } from './activities/api/ClaimReward'
import { ActivateSearchPerk } from './activities/api/ActivateSearchPerk'
import { VisualSearch } from './activities/visualSearch/VisualSearch'

import { Search as BrowserSearch } from './activities/search/BrowserSearch'
import { SearchOnBing as BrowserSearchOnBing } from './activities/search/BrowserSearchOnBing'

import { ApiSearch } from './activities/experimental/ApiSearch'
import { ApiSearchOnBing } from './activities/experimental/ApiSearchOnBing'
import { EdgeBrowsing } from './activities/experimental/EdgeBrowsing'

import type { Page } from 'patchright'
import type { BasePromotion, DashboardData } from '../interface/DashboardData'
import type { AppDashboardData, Promotion } from '../interface/AppDashBoardData'
import type { QuestChild } from '../browser/ReactFunc'
import type { BonusSearchOutcome } from '../util/ActivityConfirmation'

export default class Activities {
    private bot: MicrosoftRewardsBot

    constructor(bot: MicrosoftRewardsBot) {
        this.bot = bot
    }

    doSearch = async (page: Page, isMobile: boolean): Promise<number> => {
        if (this.bot.config.experimental.apiSearch) {
            return await new ApiSearch(this.bot).doSearch(isMobile)
        }
        return await new BrowserSearch(this.bot).doSearch(page, isMobile)
    }

    doBonusSearches = async (page: Page): Promise<BonusSearchOutcome> => {
        if (this.bot.config.experimental.apiSearch) {
            return await new ApiSearch(this.bot).doBonusSearches()
        }
        return await new BrowserSearch(this.bot).doBonusSearches(page)
    }

    doSearchOnBing = async (promotion: BasePromotion, page: Page): Promise<boolean> => {
        if (this.bot.config.experimental.apiSearchOnBing) {
            return await new ApiSearchOnBing(this.bot).doSearchOnBing(promotion)
        }
        return await new BrowserSearchOnBing(this.bot).doSearchOnBing(promotion, page)
    }

    doDailySet = async (data: DashboardData): Promise<boolean> => {
        return await new DailySet(this.bot).run(data)
    }

    doMorePromotions = async (data: DashboardData): Promise<boolean> => {
        return await new MorePromotions(this.bot).run(data)
    }

    doExtraOffers = async (): Promise<boolean> => {
        return await new ExtraOffers(this.bot).run()
    }

    doPunchCardsMobile = async (data: DashboardData): Promise<boolean> => {
        return await new PunchCards(this.bot).runMobile(data)
    }

    doPunchCardsDesktop = async (): Promise<boolean> => {
        return await new PunchCards(this.bot).runDesktop()
    }

    doUrlReward = async (promotion: BasePromotion): Promise<boolean> => {
        const urlReward = new UrlReward(this.bot)
        return await urlReward.doUrlReward(promotion)
    }

    doClaimBonusPoints = async (): Promise<boolean> => {
        const claimBonusPoints = new ClaimBonusPoints(this.bot)
        return await claimBonusPoints.claimBonusPoints()
    }

    doEnsureStreakProtection = async (): Promise<boolean> => {
        const ensureStreakProtection = new EnsureStreakProtection(this.bot)
        return await ensureStreakProtection.ensureStreakProtection()
    }

    doClaimReward = async (child: QuestChild, parentId: string): Promise<boolean> => {
        const claimReward = new ClaimReward(this.bot)
        return await claimReward.claimReward(child, parentId)
    }

    doActivateSearchPerk = async (data: DashboardData): Promise<boolean> => {
        const activateSearchPerk = new ActivateSearchPerk(this.bot)
        return await activateSearchPerk.activate(data)
    }

    doVisualSearch = async (data: DashboardData): Promise<number> => {
        const visualSearch = new VisualSearch(this.bot)
        return await visualSearch.doVisualSearch(data)
    }

    doAppReward = async (promotion: Promotion): Promise<boolean> => {
        const urlReward = new AppReward(this.bot)
        return await urlReward.doAppReward(promotion)
    }

    doReadToEarn = async (expectedPoints?: number, offerId?: string | null): Promise<boolean> => {
        const readToEarn = new ReadToEarn(this.bot)
        return await readToEarn.doReadToEarn(expectedPoints, offerId)
    }

    doDailyCheckIn = async (expectedPoints?: number): Promise<boolean> => {
        const dailyCheckIn = new DailyCheckIn(this.bot)
        return await dailyCheckIn.doDailyCheckIn(expectedPoints)
    }

    doAppPromotions = async (data: AppDashboardData): Promise<boolean> => {
        return await new AppPromotions(this.bot).run(data)
    }

    doDesktopAppQuests = async (): Promise<boolean> => {
        return await new DesktopAppQuest(this.bot).run()
    }

    doEdgeBrowsing = async (data: DashboardData, signal?: AbortSignal): Promise<void> => {
        const edgeBrowsing = new EdgeBrowsing(this.bot)
        await edgeBrowsing.run(data, signal)
    }
}
