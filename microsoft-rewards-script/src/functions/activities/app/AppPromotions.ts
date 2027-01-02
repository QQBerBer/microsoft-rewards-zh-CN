import { BaseActivity } from '../BaseActivity'
import type { AppDashboardData } from '../../../interface/AppDashBoardData'

export class AppPromotions extends BaseActivity {
    /** @returns true only when every pending app promotion was confirmed (or none were pending). */
    public async run(data: AppDashboardData): Promise<boolean> {
        const pending = data.response.promotions.filter(promotion => {
            const attributes = promotion.attributes
            return (
                attributes['complete']?.toLowerCase() === 'false' &&
                Boolean(attributes['offerid']) &&
                attributes['type'] === 'sapphire'
            )
        })

        if (!pending.length) {
            this.bot.logger.info(
                this.bot.isMobile,
                'APP-PROMOTIONS',
                'All "App Promotions" items have already been completed'
            )
            return true
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'APP-PROMOTIONS',
            `Started solving "App Promotions" items | remaining=${pending.length}`
        )
        let allOk = true
        for (const [index, promotion] of pending.entries()) {
            const ok = await this.bot.activities.doAppReward(promotion)
            if (!ok) allOk = false
            if (index < pending.length - 1) {
                await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 15000))
            }
        }
        this.bot.logger.info(this.bot.isMobile, 'APP-PROMOTIONS', `Finished processing "App Promotions" items | confirmed=${allOk}`)
        return allOk
    }
}
