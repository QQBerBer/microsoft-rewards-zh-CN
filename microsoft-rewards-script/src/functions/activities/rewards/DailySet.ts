import { BaseActivity } from '../BaseActivity'
import type { DashboardData } from '../../../interface/DashboardData'
import { PromotionActivityRunner } from './PromotionActivityRunner'

export class DailySet extends BaseActivity {
    /** @returns true only when all pending items were confirmed completed (or none were pending). */
    public async run(data: DashboardData): Promise<boolean> {
        const today = this.bot.utils.getFormattedDate()
        const todaysItems = data.dashboard.dailySetPromotions?.[today]
        if (!Array.isArray(todaysItems)) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'DAILY-SET',
                `Daily Set data is missing for ${today} - cannot confirm completion; leaving this category pending`
            )
            return false
        }

        const pending = todaysItems.filter(item => !item.complete && item.pointProgressMax > 0)

        if (!pending.length) {
            this.bot.logger.info(this.bot.isMobile, 'DAILY-SET', 'All "Daily Set" items have already been completed')
            return true
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'DAILY-SET',
            `Started solving "Daily Set" items | remaining=${pending.length}`
        )
        const ok = await new PromotionActivityRunner(this.bot).run(pending)
        this.bot.logger.info(this.bot.isMobile, 'DAILY-SET', `Finished processing "Daily Set" items | confirmed=${ok}`)
        return ok
    }
}
