import { BaseActivity } from '../BaseActivity'

interface ClaimableState {
    claimable: number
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
            const claimable = Number(attributes.claimable_points ?? 0)
            const breakdownRaw = attributes.claimable_points_breakdown
            const breakdown =
                typeof breakdownRaw === 'string'
                    ? breakdownRaw
                    : breakdownRaw
                      ? JSON.stringify(breakdownRaw)
                      : null

            return {
                claimable: Number.isFinite(claimable) ? claimable : 0,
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

    /** @returns true only when pending points are confirmed cleared (or there were none to begin with). */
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
        }

        if (before && before.claimable <= 0) {
            this.bot.logger.info(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `No claimable points pending - nothing to claim | currentBalance=${before.availablePoints ?? oldBalance}`,
                'green'
            )
            return true
        }

        if (before) {
            this.bot.logger.info(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Claimable points detected | points=${before.claimable} | balance=${before.availablePoints ?? oldBalance} | breakdown=${before.breakdown ?? 'n/a'}`
            )
        }

        const maxAttempts = before ? 3 : 1

        try {
            let lastStatus = 0

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                const { status, acknowledged } = await this.bot.browser.func.reportServerAction(actionId, [])
                lastStatus = status
                await this.bot.utils.wait(2000)

                const after = await this.readClaimableState()
                const newBalance = after?.availablePoints ?? (await this.bot.browser.func.getCurrentPoints())
                const gainedPoints = newBalance - oldBalance

                this.bot.logger.debug(
                    this.bot.isMobile,
                    'CLAIM-BONUS-POINTS',
                    `Attempt ${attempt}/${maxAttempts} | status=${status} | acknowledged=${acknowledged} | remaining=${
                        after ? after.claimable : 'unknown'
                    } | previousBalance=${oldBalance} | currentBalance=${newBalance} | pointsGained=${gainedPoints}`
                )

                if (gainedPoints > 0) {
                    this.bot.userData.currentPoints = newBalance
                    this.bot.userData.gainedPoints = (this.bot.userData.gainedPoints ?? 0) + gainedPoints
                }

                const cleared = after ? after.claimable <= 0 : gainedPoints > 0
                if (cleared) {
                    if (gainedPoints > 0) {
                        this.bot.logger.info(
                            this.bot.isMobile,
                            'CLAIM-BONUS-POINTS',
                            `Claimed pending points | pointsGained=${gainedPoints} | currentBalance=${newBalance} | attempts=${attempt}`,
                            'green'
                        )
                    } else {
                        this.bot.logger.info(
                            this.bot.isMobile,
                            'CLAIM-BONUS-POINTS',
                            `No pending points left to claim | acknowledged=${acknowledged} | pointsGained=0 | currentBalance=${newBalance}`
                        )
                    }

                    await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 10000))
                    return true
                }

                this.bot.logger.info(
                    this.bot.isMobile,
                    'CLAIM-BONUS-POINTS',
                    `Claim attempt ${attempt}/${maxAttempts} did not clear the pending balance | acknowledged=${acknowledged} | remaining=${
                        after ? after.claimable : 'unknown'
                    } | pointsGained=${gainedPoints} | currentBalance=${newBalance}`
                )

                if (attempt < maxAttempts) {
                    await this.bot.utils.wait(this.bot.utils.randomDelay(5000, 10000))
                }
            }

            this.bot.logger.warn(
                this.bot.isMobile,
                'CLAIM-BONUS-POINTS',
                `Claimable points still pending after ${maxAttempts} attempt(s) | lastStatus=${lastStatus} - please check the Rewards dashboard manually`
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
