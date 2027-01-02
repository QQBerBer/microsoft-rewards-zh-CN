import { URLs } from '../../../constants/urls'
import { BaseActivity } from '../BaseActivity'
import type { ParsedOffer } from '../../../browser/ReactFunc'

const LOG_TAG = 'EXTRA-OFFERS'
const ZH_LANG = 'zh-CN,zh;q=0.9'

/**
 * Only these activity types are explicitly verified as plain url-reward offers
 * on the /earn page. Anything else (missing, null or unfamiliar number) is
 * skipped and logged - never guessed.
 */
const KNOWN_URL_REWARD_ACTIVITY_TYPES = new Set<number>([11])

/**
 * Re-check delays (ms) after reporting an offer. Rewards credit can be delayed,
 * so a single immediate balance read is not enough to declare failure/success.
 */
const CREDIT_RECHECK_DELAYS = [2500, 4000, 6000, 8000]

/**
 * Sweeps remaining reportable offers on the /earn page that were not covered
 * by Daily Set, More Promotions or Punch Cards. The page is fetched once with
 * the account locale and once with a Chinese Accept-Language header, because
 * Rewards lists locale-specific offer ids (ENstar_* vs ZHstar_*) that may be
 * credited independently.
 *
 * Safe mode:
 * - only offers with an explicitly known activity type (11 = url reward) are
 *   reported; unknown types are skipped and listed in the log;
 * - `extraOffersDryRun` lists what would be reported without calling the report
 *   action (still requires logging in to fetch the page - dry-run is not "zero
 *   risk");
 * - balance is re-read with backoff before deciding whether points arrived.
 */
export class ExtraOffers extends BaseActivity {
    /**
     * @returns true only when the sweep actually confirmed completion:
     *   - snapshot fetched and there were no pending known-type offers, or
     *   - every reported offer showed a confirmed balance increase.
     * dry-run, failed snapshot, skipped/unknown-only results and unconfirmed credits return false.
     */
    public async run(): Promise<boolean> {
        const refreshed = await this.bot.browser.func.refreshEarnSnapshot()
        const zhSnapshot = await this.bot.browser.func.fetchEarnSnapshotForLanguage(ZH_LANG)

        if (refreshed) this.bot.reactSnapshot = refreshed

        if (!refreshed && !zhSnapshot) {
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                'Could not refresh the /earn snapshot - skipping the remaining offer sweep'
            )
            return false
        }

        const candidates: ParsedOffer[] = []
        const seen = new Set<string>()
        const collect = (offers: ParsedOffer[] | undefined): void => {
            for (const offer of offers ?? []) {
                if (seen.has(offer.offerId)) continue
                seen.add(offer.offerId)
                if (!offer.reportable || offer.points <= 0) continue
                if (/pcparent|pcchild/i.test(offer.offerId)) continue
                candidates.push(offer)
            }
        }

        collect(refreshed?.offers)
        collect(zhSnapshot?.offers)

        const pending: ParsedOffer[] = []
        const skippedUnknown: ParsedOffer[] = []
        for (const offer of candidates) {
            if (offer.activityType !== null && KNOWN_URL_REWARD_ACTIVITY_TYPES.has(offer.activityType)) {
                pending.push(offer)
            } else {
                skippedUnknown.push(offer)
            }
        }

        for (const offer of skippedUnknown) {
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                `Skipping offer with unknown activity type | offerId=${offer.offerId} | title="${offer.title}" | points=${
                    offer.points
                } | activityType=${offer.activityType === null ? 'missing' : offer.activityType} | reason=safe-mode`
            )
        }

        if (!pending.length) {
            this.bot.logger.info(
                this.bot.isMobile,
                LOG_TAG,
                `No additional reportable offers with known type on the Earn page${skippedUnknown.length ? ` | skippedUnknownType=${skippedUnknown.length}` : ''}`
            )
            return true
        }

        const dryRun = Boolean(this.bot.config.extraOffersDryRun)
        this.bot.logger.info(
            this.bot.isMobile,
            LOG_TAG,
            `Found ${pending.length} remaining offer(s) with known type | dryRun=${dryRun} | skippedUnknownType=${skippedUnknown.length}`
        )

        if (dryRun) {
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                'extraOffersDryRun=true - listing only, nothing will be reported. Note: fetching the /earn page still requires logging in to the account; dry-run is not a zero-risk operation.'
            )
            for (const offer of pending) {
                this.bot.logger.info(
                    this.bot.isMobile,
                    LOG_TAG,
                    `[dry-run] Would report | title="${offer.title || offer.offerId}" | offerId=${offer.offerId} | points=${offer.points} | activityType=${offer.activityType}`
                )
            }
            // Dry-run is deliberately NOT a completed sweep: the category stays pending
            // so turning dry-run off later the same day will still report these offers.
            return false
        }

        let allOk = true
        for (const [index, offer] of pending.entries()) {
            this.bot.logger.info(
                this.bot.isMobile,
                LOG_TAG,
                `Solving "${offer.title || offer.offerId}" | offerId=${offer.offerId} | points=${offer.points} | activityType=${offer.activityType}`
            )
            try {
                const ok = await this.reportOffer(offer)
                if (!ok) allOk = false
            } catch (error) {
                allOk = false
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

        this.bot.logger.info(this.bot.isMobile, LOG_TAG, `Finished processing remaining Earn page offers | confirmed=${allOk}`)
        return allOk
    }

    private async reportOffer(offer: ParsedOffer): Promise<boolean> {
        const actionId = this.bot.nextActions.reportActivity
        if (!actionId) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, `Skipping ${offer.offerId}: "reportActivity" not discovered`)
            return false
        }
        if (!offer.hash) {
            this.bot.logger.warn(this.bot.isMobile, LOG_TAG, `Skipping ${offer.offerId}: no live hash`)
            return false
        }
        if (offer.activityType === null || !KNOWN_URL_REWARD_ACTIVITY_TYPES.has(offer.activityType)) {
            this.bot.logger.warn(
                this.bot.isMobile,
                LOG_TAG,
                `Skipping ${offer.offerId}: activityType=${offer.activityType === null ? 'missing' : offer.activityType} is not a known type (safe-mode, refusing to guess)`
            )
            return false
        }

        const activityType = offer.activityType
        const oldBalance = this.bot.userData.currentPoints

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

        let newBalance = oldBalance
        let gainedPoints = 0
        let confirmed = false
        for (const [attempt, delay] of CREDIT_RECHECK_DELAYS.entries()) {
            await this.bot.utils.wait(delay)
            try {
                newBalance = await this.bot.browser.func.getCurrentPoints()
            } catch (error) {
                this.bot.logger.debug(
                    this.bot.isMobile,
                    LOG_TAG,
                    `Balance re-check ${attempt + 1} failed | offerId=${offer.offerId} | message=${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
                continue
            }
            gainedPoints = newBalance - oldBalance
            if (gainedPoints > 0) {
                confirmed = true
                break
            }
        }

        if (gainedPoints > 0) {
            this.bot.userData.currentPoints = newBalance
            this.bot.userData.gainedPoints = (this.bot.userData.gainedPoints ?? 0) + gainedPoints
        }

        this.bot.logger.info(
            this.bot.isMobile,
            LOG_TAG,
            `Offer result | offerId=${offer.offerId} | expected=${offer.points} | type=${activityType} | status=${status} | acknowledged=${acknowledged}` +
                ` | pointsGained=${gainedPoints} | currentBalance=${newBalance} | confirmed=${confirmed}${confirmed ? '' : ' | credit not observed yet - may arrive later'}`,
            gainedPoints > 0 ? 'green' : undefined
        )
        return confirmed && gainedPoints > 0
    }
}
