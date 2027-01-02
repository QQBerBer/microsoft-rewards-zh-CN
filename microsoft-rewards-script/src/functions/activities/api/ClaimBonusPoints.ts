import { BaseActivity } from '../BaseActivity'
import { parseClaimablePoints } from '../../../util/ActivityConfirmation'

interface ClaimableState {
    /** null when the field is missing or unreadable - never silently treated as 0. */
    claimable: number | null
    breakdown: string | null
    availablePoints: number | null
}

export class ClaimBonusPoints extends BaseActivity {
    private async readClaimableState(): Promise<ClaimableState | null> {
        try {
            const data = await this.bot.browser.func.getDashboardData()
            const dashboard = data.dashboard as unknown as Record<string, any>
            const promotion = dashboard.pointClaimCardPromotion ?? dashboard.pointClaimBannerPromotion
            const attributes = (promotion?.attributes ?? {}) as Record<string, any>
            const claimable = parseClaimablePoints(attributes)
            const breakdownRaw = attributes.claimable_points_breakdown
            const breakdown =
                typeof breakdownRaw === 'string'
                    ? breakdownRaw
                    : breakdownRaw
                      ? JSON.stringify(breakdownRaw)
                      : null

            return {
                claimable,
                breakdown,
                availablePoints:
                    typeof data.dashboard.userStatus?.availablePoints === 'number'
                        ? data.dashboard.userStatus.availablePoints
                        : null
            }
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Could not read claimable state | message=${error instanceof Error ? error.message : String(error)}`
            )
            return null
        }
    }

    /**
     * @returns true only when pending points are confirmed cleared (claimable_points is a
     * readable number <= 0), or there were none to begin with. Missing fields, unreadable
     * state and partial claims stay pending; balance gains are counted incrementally so a
     * retry never double-counts the same points.
     */
    public async claimBonusPoints(): Promise<boolean> {
        const actionId = this.bot.nextActions.reportClaimAllPoints
        const oldBalance = this.bot.userData.currentPoints

        this.bot.logger.info(
            this.bot.isMobile,
            'CLAIM-BONUS-POINTS',
            `Checking claimable points | geo=${this.bot.userData.geoLocale} | currentBalance=${oldBalance}`
        )

        if (!actionId) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                'Skipping: "reportClaimAllPoints" action id not discovered in bundle'
            )
            return false
        }

        const before = await this.readClaimableState()

        if (!before) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                'Could not read the claimable-points state - try once and verify result'
            )
        } else if (before.claimable === null) {
            this.bot.logger.warn(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                'claimable_points field is missing or unreadable in the dashboard response - refusing to treat it as 0; will try once and verify'
            )
        }

        if (before && before.claimable !== null && before.claimable <= 0) {
            this.bot.logger.info(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `No claimable points pending - nothing to claim | currentBalance=${before.availablePoints ?? oldBalance}`,
                'green'
            )
            return true
        }

        if (before && before.claimable !== null) {
            this.bot.logger.info(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Claimable points detected | points=${before.claimable} | balance=${before.availablePoints ?? oldBalance} | breakdown=${before.breakdown ?? 'n/a'}`
            )
        }

        // Only retry when the pending amount is readable; an unreadable state gets one blind attempt.
        const maxAttempts = before && before.claimable !== null ? 3 : 1

        try {
            let lastStatus = 0
            let lastBalance = oldBalance
            let totalGained = 0

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                const { status, acknowledged } = await this.bot.browser.func.reportServerAction(actionId, [])
                lastStatus = status
                await this.bot.utils.wait(2000)

                const after = await this.readClaimableState()
                const newBalance = after?.availablePoints ?? (await this.bot.browser.func.getCurrentPoints())
                // Count only the incremental gain since the previous attempt, never the
                // whole delta from the starting balance again.
                const gainedNow = newBalance - lastBalance
                if (gainedNow > 0) {
                    this.bot.userData.currentPoints = newBalance
                    this.bot.userData.gainedPoints = (this.bot.userData.gainedPoints ?? 0) + gainedNow
                    totalGained += gainedNow
                    lastBalance = newBalance
                } else if (gainedNow < 0) {
                    lastBalance = newBalance
                }

                this.bot.logger.debug(
                    this.bot.isMobile,
                    'CLAIM-BONUS-POINTS',
                    `Attempt ${attempt}/${maxAttempts} | status=${status} | acknowledged=${acknowledged} | remaining=${
                        after && after.claimable !== null ? after.claimable : 'unknown'
                    } | previousBalance=${oldBalance} | currentBalance=${newBalance} | gainedNow=${Math.max(0, gainedNow)} | totalGained=${totalGained}`
                )

                if (!after || after.claimable === null) {
                    this.bot.logger.warn(
                        this.bot.isMobile,
                        'CLAIM-BONUS-POINTS',
                        `Could not read claimable_points after attempt ${attempt} - cannot confirm the pending points are cleared; not marking complete`
                    )
                    break
                }

                if (after.claimable <= 0) {
                    if (totalGained > 0) {
                        this.bot.logger.info(
                            this.bot.isMobile,
                            'CLAIM-BONUS-POINTS',
                            `Claimed pending points | pointsGained=${totalGained} | currentBalance=${newBalance} | attempts=${attempt}`,
                            'green'
                        )
                    } else {
                        this.bot.logger.info(
                            this.bot.isMobile,
                            'CLAIM-BONUS-POINTS',
                            `No pending points left to claim | acknowledged=${acknowledged} | pointsGained=${totalGained} | currentBalance=${newBalance}`
                        )
                    }

                    await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 10000))
                    return true
                }

                this.bot.logger.info(
                    this.bot.isMobile,
                    'CLAIM-BONUS-POINTS',
                    `Claim attempt ${attempt}/${maxAttempts} did not clear the pending balance | acknowledged=${acknowledged} | remaining=${after.claimable} | pointsGained=${totalGained} | currentBalance=${newBalance}`
                )

                if (attempt < maxAttempts) {
                    await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 10000))
                }
            }

            this.bot.logger.warn(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Claimable points still pending or unconfirmed after ${maxAttempts} attempt(s) | lastStatus=${lastStatus} - please check the Rewards dashboard manually`
            )
            return false
        } catch (error) {
            this.bot.logger.error(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Error in claimBonusPoints | message=${error instanceof Error ? error.message : String(error)}`
            )
            return false
        }
    }
}
