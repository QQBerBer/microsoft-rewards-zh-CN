import type { Cookie } from 'patchright'

import type { MicrosoftRewardsBot } from '../../../index'
import { URLs } from '../../../constants/urls'
import { MS_REWARDS_DESKTOP_APP_USER_AGENT } from '../../../constants/userAgents'

/**
 * Desktop Rewards App weekly Exclusive Quest.
 *
 * The quest only exposes its unlocked children (with a per-offer `hash`) when
 * `/earn` and `/earn/quest/...` are requested with the desktop app identity.
 * A normal browser UA renders every child as locked and without a hash, which
 * is why the regular punch-card flow cannot touch it.
 */
const DESKTOP_APP_HEADERS: Record<string, string> = {
    'User-Agent': MS_REWARDS_DESKTOP_APP_USER_AGENT,
    'X-MSRewards-App': '1',
    'X-Rewards-Source': 'msrewards-desktop',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
}

const WEEKLY_PARENT_PATTERN = /WW_pcparent_RewardsApp_weekly/i
const QUEST_PATH_PATTERN = /\/earn\/quest\/([A-Za-z0-9_%.-]*punchcard[A-Za-z0-9_%.-]*)/g
const QUEST_CHILD_PATTERN = /\{[^{}]*"offerId"\s*:\s*"([A-Za-z0-9_]*_pcchild[^"]+)"[^{}]*\}/g
const ACTION_PATTERN = /createServerReference\s*\)?\s*\(\s*"([a-f0-9]{40,64})"([\s\S]{0,900}?)\)/g

// Earn route tree used by the rewards Next.js app (same shape as the browser session).
const EARN_ROUTER_STATE_TREE = JSON.stringify([
    '',
    {
        children: [
            '(nav)',
            { children: ['earn', { children: ['PAGE', {}, null, null, 4096] }, null, null, 4096] },
            null,
            null,
            4096
        ]
    },
    null,
    null,
    4112
])

interface DesktopQuestChild {
    offerId: string
    hash: string
    href: string
    title: string
    isCompleted: boolean
    isLocked: boolean
}

export class DesktopAppQuest {
    private bot: MicrosoftRewardsBot

    constructor(bot: MicrosoftRewardsBot) {
        this.bot = bot
    }

    async run(): Promise<boolean> {
        const tag = 'DESKTOP-APP-QUEST'

        try {
            this.bot.logger.info(this.bot.isMobile, tag, 'Checking desktop Rewards app weekly Exclusive Quest')

            const earnHtml = await this.requestText(URLs.rewards.earn, URLs.rewards.referer)
            if (!earnHtml) {
                this.bot.logger.warn(this.bot.isMobile, tag, 'Could not load /earn with the desktop app identity')
                return false
            }

            const parentIds = this.extractParentIds(earnHtml)
            if (!parentIds.length) {
                this.bot.logger.info(this.bot.isMobile, tag, 'No desktop app weekly quest is live this week')
                return true
            }

            const actionId = await this.resolveReportActivityAction(earnHtml)
            if (!actionId) {
                this.bot.logger.warn(
                    this.bot.isMobile,
                    tag,
                    'Could not resolve the reportActivity server action; skipping this run'
                )
                return false
            }

            const deploymentId = this.extractDeploymentId(earnHtml)

            let allOk = true
            for (const parentId of parentIds) {
                const ok = await this.runQuest(parentId, actionId, deploymentId)
                if (!ok) allOk = false
            }
            return allOk
        } catch (error) {
            this.bot.logger.error(
                this.bot.isMobile,
                tag,
                `Unexpected failure | message=${error instanceof Error ? error.message : String(error)}`
            )
            return false
        }
    }

    private async runQuest(parentId: string, actionId: string, deploymentId: string): Promise<boolean> {
        const tag = 'DESKTOP-APP-QUEST'
        const questUrl = URLs.rewards.quest(encodeURIComponent(parentId))

        this.bot.logger.info(this.bot.isMobile, tag, `Found weekly quest card: ${parentId}`)

        const questHtml = await this.requestText(questUrl, URLs.rewards.earn)
        if (!questHtml) {
            this.bot.logger.warn(this.bot.isMobile, tag, `Could not load quest page: ${parentId}`)
            return false
        }

        const children = this.parseChildren(questHtml)
        const pending = children.filter(child => !child.isCompleted && !child.isLocked)

        this.bot.logger.info(
            this.bot.isMobile,
            tag,
            `Quest children | total=${children.length} | completed=${children.filter(c => c.isCompleted).length} | locked=${children.filter(c => c.isLocked).length} | pending=${pending.length}`
        )

        if (!children.length) {
            this.bot.logger.debug(this.bot.isMobile, tag, 'No child activities parsed; quest may be finished or not started')
            return false
        }

        if (!pending.length) {
            this.bot.logger.info(this.bot.isMobile, tag, 'Today\'s desktop app activity is already completed')
            return true
        }

        for (const child of pending) {
            this.bot.logger.info(this.bot.isMobile, tag, `Completing child: ${child.title} (${child.offerId})`)

            if (/bing\.com\/search/i.test(child.href)) {
                const reported = await this.reportAppSearch(child.href)
                this.bot.logger.info(
                    this.bot.isMobile,
                    tag,
                    `In-app search report ${reported ? 'accepted' : 'sent'} for ${child.offerId}`
                )
            } else if (child.href.startsWith('/')) {
                await this.requestText(URLs.rewards.path(child.href), questUrl).catch(() => null)
            }

            await this.wait(2500, 4500)

            const accepted = await this.submitChild(child, questUrl, actionId, deploymentId)
            this.bot.logger.info(
                this.bot.isMobile,
                tag,
                `Submit ${accepted ? 'acknowledged' : 'not acknowledged'} for ${child.offerId}`
            )

            await this.wait(3000, 5000)
        }

        const verifiedHtml = await this.requestText(questUrl, questUrl)
        if (!verifiedHtml) {
            this.bot.logger.warn(this.bot.isMobile, tag, 'Could not reload the quest page to verify progress')
            return false
        }

        const after = this.parseChildren(verifiedHtml)
        // Completed children disappear from the quest page, so absence is the
        // strongest completion signal; fall back to isCompleted when present.
        const afterById = new Map(after.map(child => [child.offerId, child]))
        const afterIds = new Set(after.map(child => child.offerId))
        const completedNow = children.filter(child => child.isCompleted || !afterIds.has(child.offerId)).length
        const total = children.length
        const pendingStillOpen = pending.filter(child => {
            const still = afterById.get(child.offerId)
            return still !== undefined && !still.isCompleted
        }).length
        const points = this.extractPoints(verifiedHtml)

        this.bot.logger.info(
            this.bot.isMobile,
            tag,
            `Verification | completed=${completedNow}/${total} | pendingStillOpen=${pendingStillOpen} | questPoints=${points ?? 'unknown'} | confirmed=${pendingStillOpen === 0}`
        )
        return pendingStillOpen === 0
    }

    private async submitChild(
        child: DesktopQuestChild,
        questUrl: string,
        actionId: string,
        deploymentId: string
    ): Promise<boolean> {
        const headers: Record<string, string> = {
            ...DESKTOP_APP_HEADERS,
            Accept: 'text/x-component',
            'Content-Type': 'text/plain;charset=UTF-8',
            'Next-Action': actionId,
            'Next-Router-State-Tree': encodeURIComponent(EARN_ROUTER_STATE_TREE),
            Referer: questUrl,
            Origin: URLs.rewards.origin,
            Cookie: this.buildCookieHeader()
        }

        if (deploymentId) headers['X-Deployment-Id'] = deploymentId

        try {
            const response = await this.bot.http.request<string>({
                url: URLs.rewards.earn,
                method: 'POST',
                headers,
                data: JSON.stringify([
                    child.hash,
                    11,
                    {
                        offerid: child.offerId,
                        isPromotional: '$undefined',
                        timezoneOffset: String(new Date().getTimezoneOffset())
                    }
                ]),
                responseType: 'text',
                retries: 0,
                timeout: 30000
            })

            return response.status >= 200 && response.status < 300
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'DESKTOP-APP-QUEST',
                `Server action failed for ${child.offerId} | message=${error instanceof Error ? error.message : String(error)}`
            )
            return false
        }
    }

    private async reportAppSearch(href: string): Promise<boolean> {
        const cookie = this.buildCookieHeader()

        try {
            await this.bot.http.request({
                url: `${URLs.bing.origin}/rewardsapp/ncheader`,
                method: 'GET',
                headers: {
                    ...DESKTOP_APP_HEADERS,
                    Referer: `${URLs.bing.origin}/`,
                    Cookie: cookie
                },
                responseType: 'text',
                retries: 0,
                timeout: 20000
            })
        } catch {
            // The header call is best-effort; the report call below is what matters.
        }

        try {
            const response = await this.bot.http.request<string>({
                url: `${URLs.bing.origin}/rewardsapp/reportActivity`,
                method: 'POST',
                headers: {
                    ...DESKTOP_APP_HEADERS,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Referer: `${URLs.bing.origin}/`,
                    Cookie: cookie
                },
                data: `url=${encodeURIComponent(href)}&V=web`,
                responseType: 'text',
                retries: 0,
                timeout: 20000
            })

            return /true/i.test(String(response.data ?? ''))
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'DESKTOP-APP-QUEST',
                `In-app search report failed | message=${error instanceof Error ? error.message : String(error)}`
            )
            return false
        }
    }

    private extractParentIds(html: string): string[] {
        const ids = [...html.matchAll(QUEST_PATH_PATTERN)].map(match => {
            try {
                return decodeURIComponent(match[1]!)
            } catch {
                return match[1]!
            }
        })

        return [...new Set(ids)].filter(id => WEEKLY_PARENT_PATTERN.test(id))
    }

    private parseChildren(html: string): DesktopQuestChild[] {
        const text = html
            .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
            .replace(/\\"/g, '"')

        const children: DesktopQuestChild[] = []
        const seen = new Set<string>()

        for (const match of text.matchAll(QUEST_CHILD_PATTERN)) {
            const block = match[0]
            const offerId = match[1]!
            if (seen.has(offerId)) continue
            seen.add(offerId)

            const stringField = (name: string): string => {
                const value = new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(block)
                return value?.[1] ?? ''
            }

            children.push({
                offerId,
                hash: stringField('hash'),
                href: stringField('href'),
                title: stringField('ariaLabel') || offerId,
                isCompleted: /"isCompleted"\s*:\s*true/.test(block),
                isLocked: /"isLocked"\s*:\s*true/.test(block)
            })
        }

        return children
    }

    private extractPoints(html: string): number | null {
        const match = /\((\d+)\s*\/\s*70\)/.exec(html)
        return match ? Number(match[1]) : null
    }

    private extractDeploymentId(html: string): string {
        const match =
            /[?&](?:amp;)?dpl=([A-Za-z0-9._-]+)/.exec(html) ?? /"buildId":"([A-Za-z0-9._-]+)"/.exec(html)
        return match?.[1] ?? ''
    }

    private async resolveReportActivityAction(html: string): Promise<string> {
        const chunkPaths = [
            ...new Set(
                [...html.matchAll(/(\/_next\/static\/chunks\/[a-zA-Z0-9_\-/.]+\.js)/g)].map(match => match[1]!)
            )
        ]

        for (const path of chunkPaths.slice(0, 60)) {
            const chunk = await this.requestText(URLs.rewards.path(path), URLs.rewards.earn)
            if (!chunk) continue

            for (const match of chunk.matchAll(ACTION_PATTERN)) {
                const id = match[1]!
                const windowText = chunk.slice(match.index, match.index + 1200)
                if (/\breportActivity\b/.test(windowText)) return id
            }
        }

        return ''
    }

    private async requestText(url: string, referer: string): Promise<string | null> {
        try {
            const response = await this.bot.http.request<string>({
                url,
                method: 'GET',
                headers: {
                    ...DESKTOP_APP_HEADERS,
                    Referer: referer,
                    Cookie: this.buildCookieHeader()
                },
                responseType: 'text',
                retries: 1,
                timeout: 30000
            })

            return typeof response.data === 'string' ? response.data : null
        } catch (error) {
            this.bot.logger.debug(
                this.bot.isMobile,
                'DESKTOP-APP-QUEST',
                `Request failed | url=${url} | message=${error instanceof Error ? error.message : String(error)}`
            )
            return null
        }
    }

    private buildCookieHeader(): string {
        const cookies: Cookie[] =
            this.bot.cookies.desktop.length > 0 ? this.bot.cookies.desktop : this.bot.cookies.mobile
        const now = Date.now() / 1000

        return cookies
            .filter(cookie => {
                if (cookie.expires !== -1 && cookie.expires <= now) return false
                const domain = cookie.domain.replace(/^\./, '').toLowerCase()
                return (
                    domain.endsWith('bing.com') ||
                    domain.endsWith('live.com') ||
                    domain.endsWith('microsoft.com') ||
                    domain.endsWith('msn.com')
                )
            })
            .map(cookie => `${cookie.name}=${cookie.value}`)
            .join('; ')
    }

    private async wait(minMs: number, maxMs: number): Promise<void> {
        const delay = this.bot.utils.randomNumber(minMs, maxMs)
        await this.bot.utils.wait(delay)
    }
}
