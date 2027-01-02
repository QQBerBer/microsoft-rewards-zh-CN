import { BaseActivity } from '../BaseActivity'
import type { BasePromotion } from '../../../interface/DashboardData'

export class PromotionActivityRunner extends BaseActivity {
    public async run(promotions: BasePromotion[]): Promise<boolean> {
        let allOk = true
        for (const [index, promotion] of promotions.entries()) {
            try {
                const ok = await this.runPromotion(promotion)
                if (!ok) allOk = false
                if (index < promotions.length - 1) {
                    await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 15000))
                }
            } catch (error) {
                allOk = false
                this.bot.logger.error(
                    this.bot.isMobile,
                    'ACTIVITY',
                    `Error while solving activity "${promotion.title}" | message=${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
            }
        }
        return allOk
    }

    private async runPromotion(promotion: BasePromotion): Promise<boolean> {
        const type = promotion.promotionType?.toLowerCase() ?? ''
        const name = promotion.name?.toLowerCase() ?? ''
        const offerId = promotion.offerId

        this.bot.logger.debug(
            this.bot.isMobile,
            'ACTIVITY',
            `Processing activity | title="${promotion.title}" | offerId=${offerId} | type=${type}`
        )

        if (type !== 'urlreward') {
            this.bot.logger.warn(
                this.bot.isMobile,
                'ACTIVITY',
                `Skipped activity "${promotion.title}" | offerId=${offerId} | reason=unsupported type "${
                    promotion.promotionType
                }" - NOT confirmed complete; will retry next trigger`
            )
            return false
        }

        const isSearchOnBing = name.includes('exploreonbing')
        if (isSearchOnBing && !this.bot.config.activities.searchOnBing) {
            this.logDisabled('SearchOnBing', offerId)
            return false
        }
        if (!isSearchOnBing && !this.bot.config.activities.urlReward) {
            this.logDisabled('UrlReward', offerId)
            return false
        }

        if (isSearchOnBing) {
            this.bot.logger.info(
                this.bot.isMobile,
                'ACTIVITY',
                `Found activity type "SearchOnBing" | title="${promotion.title}" | offerId=${offerId}`
            )
            const page = this.bot.isMobile ? this.bot.mainMobilePage : this.bot.mainDesktopPage
            return await this.bot.activities.doSearchOnBing(promotion, page)
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'ACTIVITY',
            `Found activity type "UrlReward" | title="${promotion.title}" | offerId=${offerId}`
        )
        return await this.bot.activities.doUrlReward(promotion)
    }

    private logDisabled(activity: string, offerId: string): void {
        this.bot.logger.info(
            this.bot.isMobile,
            'ACTIVITY',
            `Skipping "${activity}" (disabled in config) | offerId=${offerId} - NOT confirmed complete; enabling it later today will still process it on the next trigger`
        )
    }
}
