import { BaseActivity } from '../BaseActivity'
import type { BasePromotion, DashboardData } from '../../../interface/DashboardData'
import { PromotionActivityRunner } from './PromotionActivityRunner'

export class MorePromotions extends BaseActivity {
    /** @returns true only when all pending promotions were confirmed completed (or none were pending). */
    public async run(data: DashboardData): Promise<boolean> {
        if (
            !Array.isArray(data.dashboard.morePromotions) &&
            !Array.isArray(data.dashboard.morePromotionsWithoutPromotionalItems)
        ) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'MORE-PROMOTIONS',
                'More Promotions data is missing from the dashboard - cannot confirm completion; leaving this category pending'
            )
            return false
        }

        const promotions = [
            ...new Map(
                [
                    ...(data.dashboard.morePromotions ?? []),
                    ...(data.dashboard.morePromotionsWithoutPromotionalItems ?? [])
                ]
                    .filter(Boolean)
                    .map(promotion => [promotion.offerId, promotion as BasePromotion] as const)
            ).values()
        ]

        const pending = promotions.filter(promotion => this.isActionable(promotion))
        if (!pending.length) {
            this.bot.logger.info(
                this.bot.isMobile,
                'MORE-PROMOTIONS',
                'All "More Promotions" items have already been completed'
            )
            return true
        }

        this.bot.logger.info(
            this.bot.isMobile,
            'MORE-PROMOTIONS',
            `Started solving "More Promotions" items | remaining=${pending.length}`
        )
        const ok = await new PromotionActivityRunner(this.bot).run(pending)
        this.bot.logger.info(
            this.bot.isMobile,
            'MORE-PROMOTIONS',
            `Finished processing "More Promotions" items | confirmed=${ok}`
        )
        return ok
    }

    private isActionable(promotion: BasePromotion): boolean {
        if (promotion.complete || promotion.pointProgressMax <= 0) return false
        if (promotion.exclusiveLockedFeatureStatus === 'locked' || !promotion.promotionType) return false
        if (promotion.priority < 0 && promotion.exclusiveLockedFeatureStatus !== 'unlocked') return false
        return this.getAttribute(promotion, 'promotional') !== 'True'
    }

    private getAttribute(promotion: BasePromotion, key: string): unknown {
        const attributes = promotion.attributes
        if (!attributes || typeof attributes !== 'object') return undefined
        return (attributes as Record<string, unknown>)[key]
    }
}
