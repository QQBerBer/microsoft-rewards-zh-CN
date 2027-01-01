import { URLs } from '../../../constants/urls'
import { BaseActivity } from '../BaseActivity'
import type { ParsedOffer } from '../../../browser/ReactFunc'

const LOG_TAG = 'EXTRA-OFFERS'
const ZH_LANG = 'zh-CN,zh;q=0.9'

/**
 * Sweeps every remaining reportable offer on the /earn page that was not
 * covered by Daily Set, More Promotions or Punch Cards. The page is fetched
 * once with the account locale and once with a Chinese Accept-Language header,
 * because Rewards lists locale-specific offer ids (ENstar_* vs ZHstar_*) that
 * are credited independently.
 */
export class ExtraOffers extends BaseActivity {
    public async run(): Promise<void> {
        const refreshed = await this.bot.browser.func.refreshEarnSnapshot()
        const zhSnapshot = await this.bot.browser.func.fetchEarnSnapshotForLanguage(ZH_LANG)

        if (refreshed) this.bot.reactSnapshot = refreshed

        if (!refreshed && !zhSnapshot) {
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                'Could not refresh the /earn snapshot - skipping the remaining offer sweep'
            )
            return
        }

        const pending: ParsedOffer[] = []
        const seen = new Set<string>()
        const collect = (offers: ParsedOffer[] | undefined): void => {
            for (const offer of offers ?? []) {
                if (seen.has(offer.offerId)) continue
                seen.add(offer.offerId)
                if (!offer.reportable || offer.points <= 0) continue
                if (/pcparent|pcchild/i.test(offer.offerId)) continue
                pending.push(offer)
            }
        }

        collect(refreshed?.offers)
        collect(zhSnapshot?.offers)

        if (!pending.length) {
            this.bot.logger.info(this.bot.isMobile, LOG_TAG, 'No additional reportable offers on the Earn page')
            return
        }

        this.bot.logger.info(
            this.bot.isMobile,
            LOG_TAG,
            `Found ${pending.length} remaining offer(s) on the Earn page`
        )

        for (const [index, offer] of pending.entries()) {
            this.bot.logger.info(
                this.bot.isMobile,
                LOG_TAG,
                `Solving "${offer.title || offer.offerId}" | offerId=${offer.offerId} | points=${offer.points}`
            )
            try {
                await this.reportOffer(offer)
            } catch (error) {
                this.bot.logger.error(
                    this.bot.isMobile,
                    LOG_TAG,
                    `Error while solving offer "${offer.title || offer.offerId}" | message=${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
            }

            if (index < pending.length - 1) {
                await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 15000))
            }
        }

        this.bot.logger.info(this.bot.isMobile, LOG_TAG, 'Finished processing remaining Earn page offers')
    }

    private async reportOffer(offer: ParsedOffer): Promise<void> {
        const actionId = this.bot.nextActions.reportActivity
        if (!actionId) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, `Skipping ${offer.offerId}: "reportActivity" not discovered`)
            return
        }
        if (!offer.hash) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, `Skipping ${offer.offerId}: no live hash`)
            return
        }

        const oldBalance = this.bot.userData.currentPoints
        const activityType = offer.activityType ?? 11

        const { status, acknowledged } = await this.bot.browser.func.reportServerAction(
            actionId,
            [
                offer.hash,
                activityType,
                {
                    offerid: offer.offerId,
                    isPromotional: offer.isPromotional ? true : '$undefined',
                    timezoneOffset: this.bot.userData.timezoneOffset
                }
            ],
            {
                url: URLs.rewards.dashboard,
                referer: URLs.rewards.dashboard,
                routerStateTree: this.bot.browser.react.routerStateTree('dashboard')
            }
        )

        await this.bot.utils.wait(2500)

        const newBalance = await this.bot.browser.func.getCurrentPoints()
        const gainedPoints = newBalance - oldBalance
        if (gainedPoints > 0) {
            this.bot.userData.currentPoints = newBalance
            this.bot.userData.gainedPoints = (this.bot.userData.gainedPoints ?? 0) + gainedPoints
        }

        this.bot.logger.info(
            this.bot.isMobile,
            LOG_TAG,
            `Offer result | offerId=${offer.offerId} | expected=${offer.points} | status=${status} | acknowledged=${acknowledged}` +
                ` | pointsGained=${gainedPoints} | currentBalance=${newBalance}`,
            gainedPoints > 0 ? 'green' : undefined
        )
    }
}
