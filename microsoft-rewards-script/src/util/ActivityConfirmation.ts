/**
 * Shared "did this category really finish?" decisions for the daily ledger.
 * Kept as pure functions so the behaviour can be unit-tested without a browser.
 */

export interface SearchRunOutcome {
    pointsGained: number
    /** Points still missing after the session, or null when the quota re-check failed. */
    remainingPoints: number | null
    /** True only when the quota was re-read and confirmed to be 0. */
    confirmed: boolean
}

export type BonusOutcome = 'complete' | 'no-offer' | 'partial' | 'failed'

export interface BonusSearchOutcome {
    pointsGained: number
    outcome: BonusOutcome
    reason: string
}

export interface LedgerDecision {
    mark: boolean
    points?: number
    reason: string
}

/**
 * Search categories are only marked complete when:
 * - a search actually ran this trigger AND the post-search quota re-check confirms 0 remaining; or
 * - no search ran because the pre-search plan already showed 0 remaining (quota already full).
 * Partial progress (points > 0 but quota still remaining), failed re-checks and unknown states stay pending.
 */
export function decideSearchLedger(input: {
    pending: boolean
    workerEnabled: boolean
    ran: boolean
    result: SearchRunOutcome | null
    plannedRemaining: number | null
}): LedgerDecision {
    if (!input.pending) return { mark: false, reason: 'not-pending' }
    if (input.ran) {
        if (!input.result) return { mark: false, reason: 'no-result' }
        if (input.result.confirmed) {
            return { mark: true, points: input.result.pointsGained, reason: 'quota-complete' }
        }
        return {
            mark: false,
            reason:
                input.result.remainingPoints === null
                    ? 'quota-recheck-failed'
                    : `quota-remaining=${input.result.remainingPoints}`
        }
    }
    if (input.workerEnabled && input.plannedRemaining !== null && input.plannedRemaining <= 0) {
        return { mark: true, points: 0, reason: 'quota-already-complete' }
    }
    return { mark: false, reason: 'not-run-unconfirmed' }
}

/**
 * Bonus searches have no dashboard quota. "Offer complete" and "no active bonus offer"
 * are both settled states; partial/failed sessions stay pending for the next trigger.
 */
export function decideBonusLedger(pending: boolean, result: BonusSearchOutcome | null): LedgerDecision {
    if (!pending) return { mark: false, reason: 'not-pending' }
    if (!result) return { mark: false, reason: 'not-run' }
    if (result.outcome === 'complete') {
        return { mark: true, points: result.pointsGained, reason: 'offer-complete' }
    }
    if (result.outcome === 'no-offer') {
        return { mark: true, points: 0, reason: 'no-active-offer' }
    }
    return { mark: false, reason: `${result.outcome}${result.reason ? `:${result.reason}` : ''}` }
}

export function isReadToEarnConfirmed(
    expectedPoints: number | undefined,
    totalGained: number,
    articlesRead: number,
    articleCount: number
): boolean {
    if (expectedPoints !== undefined) {
        if (expectedPoints <= 0) return true
        return totalGained >= expectedPoints
    }
    return articlesRead >= articleCount
}

/** Missing or non-numeric claimable_points must be "unknown", never silently treated as 0. */
export function parseClaimablePoints(attributes: Record<string, unknown> | undefined): number | null {
    if (!attributes) return null
    const raw = attributes.claimable_points
    if (raw === undefined || raw === null || raw === '') return null
    const value = typeof raw === 'number' ? raw : Number(raw)
    if (!Number.isFinite(value)) return null
    return value
}
