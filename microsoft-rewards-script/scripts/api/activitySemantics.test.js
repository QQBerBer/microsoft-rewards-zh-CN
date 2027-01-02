// 活动成功布尔值与台账判定回归测试：覆盖搜索部分完成、字段缺失、
// 禁用/不支持活动、Read to Earn 中断、Claim 重试累加等行为。
// 依赖 `npm run build` 生成的 dist/ 产物。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    decideSearchLedger,
    decideBonusLedger,
    isReadToEarnConfirmed,
    parseClaimablePoints
} = require('../../dist/util/ActivityConfirmation.js');
const { PromotionActivityRunner } = require('../../dist/functions/activities/rewards/PromotionActivityRunner.js');
const { DailySet } = require('../../dist/functions/activities/rewards/DailySet.js');
const { ClaimBonusPoints } = require('../../dist/functions/activities/api/ClaimBonusPoints.js');

function makeBot(overrides = {}) {
    const logs = [];
    const logger = {
        debug: (...args) => logs.push(['debug', ...args]),
        info: (...args) => logs.push(['info', ...args]),
        warn: (...args) => logs.push(['warn', ...args]),
        error: (...args) => logs.push(['error', ...args])
    };
    return {
        isMobile: false,
        logger,
        logs,
        config: {
            activities: { urlReward: true, searchOnBing: true },
            searchSettings: { readDelay: { min: 0, max: 0 } }
        },
        utils: {
            getFormattedDate: () => '20270102',
            wait: async () => {},
            randomDelay: () => 0
        },
        userData: { currentPoints: 100, gainedPoints: 0 },
        nextActions: {},
        ...overrides
    };
}

test('search ledger: partial points are not marked complete', () => {
    const partial = decideSearchLedger({
        pending: true,
        workerEnabled: true,
        ran: true,
        result: { pointsGained: 3, remainingPoints: 12, confirmed: false },
        plannedRemaining: 15
    });
    assert.equal(partial.mark, false);
    assert.match(partial.reason, /quota-remaining=12/);
});

test('search ledger: confirmed quota 0 is marked complete even with 0 points gained', () => {
    const done = decideSearchLedger({
        pending: true,
        workerEnabled: true,
        ran: true,
        result: { pointsGained: 0, remainingPoints: 0, confirmed: true },
        plannedRemaining: 0
    });
    assert.equal(done.mark, true);
    assert.equal(done.points, 0);
    assert.equal(done.reason, 'quota-complete');
});

test('search ledger: already-full quota without running a search marks complete', () => {
    const already = decideSearchLedger({
        pending: true,
        workerEnabled: true,
        ran: false,
        result: null,
        plannedRemaining: 0
    });
    assert.equal(already.mark, true);
    assert.equal(already.points, 0);
    assert.equal(already.reason, 'quota-already-complete');
});

test('search ledger: failed quota re-check or skipped search without zero quota stays pending', () => {
    const failed = decideSearchLedger({
        pending: true,
        workerEnabled: true,
        ran: true,
        result: { pointsGained: 5, remainingPoints: null, confirmed: false },
        plannedRemaining: 10
    });
    assert.equal(failed.mark, false);
    assert.equal(failed.reason, 'quota-recheck-failed');

    const skipped = decideSearchLedger({
        pending: true,
        workerEnabled: true,
        ran: false,
        result: null,
        plannedRemaining: 10
    });
    assert.equal(skipped.mark, false);
});

test('bonus ledger: complete and no-offer are settled, partial/failed are not', () => {
    assert.equal(decideBonusLedger(true, { pointsGained: 10, outcome: 'complete', reason: 'ok' }).mark, true);
    const noOffer = decideBonusLedger(true, { pointsGained: 0, outcome: 'no-offer', reason: 'none' });
    assert.equal(noOffer.mark, true);
    assert.equal(noOffer.points, 0);
    assert.equal(decideBonusLedger(true, { pointsGained: 5, outcome: 'partial', reason: 'stagnant' }).mark, false);
    assert.equal(decideBonusLedger(true, { pointsGained: 0, outcome: 'failed', reason: 'x' }).mark, false);
    assert.equal(decideBonusLedger(true, null).mark, false);
});

test('read to earn: partial completion is false, full target/expected is true', () => {
    assert.equal(isReadToEarnConfirmed(30, 15, 5, 10), false);
    assert.equal(isReadToEarnConfirmed(30, 30, 5, 10), true);
    assert.equal(isReadToEarnConfirmed(0, 0, 0, 10), true);
    assert.equal(isReadToEarnConfirmed(undefined, 3, 5, 10), false);
    assert.equal(isReadToEarnConfirmed(undefined, 30, 10, 10), true);
});

test('claimable_points: missing or non-numeric is null, not 0', () => {
    assert.equal(parseClaimablePoints(undefined), null);
    assert.equal(parseClaimablePoints({}), null);
    assert.equal(parseClaimablePoints({ claimable_points: '' }), null);
    assert.equal(parseClaimablePoints({ claimable_points: 'abc' }), null);
    assert.equal(parseClaimablePoints({ claimable_points: 0 }), 0);
    assert.equal(parseClaimablePoints({ claimable_points: '5' }), 5);
});

test('promotion runner: unsupported type and config-disabled activity return false', async () => {
    const bot = makeBot();
    const runner = new PromotionActivityRunner(bot);
    const unsupported = await runner.run([
        { offerId: 'quiz-1', title: 'Quiz', promotionType: 'quiz' }
    ]);
    assert.equal(unsupported, false);

    const disabledBot = makeBot();
    disabledBot.config.activities.urlReward = false;
    const disabled = await new PromotionActivityRunner(disabledBot).run([
        { offerId: 'url-1', title: 'Read article', name: 'urlreward', promotionType: 'urlreward' }
    ]);
    assert.equal(disabled, false);
});

test('daily set: missing dashboard data is not treated as complete', async () => {
    const bot = makeBot();
    const result = await new DailySet(bot).run({ dashboard: {} });
    assert.equal(result, false);
    assert.ok(bot.logs.some(([, , , msg]) => String(msg).includes('missing')));
});

test('daily set: all completed items are still confirmed complete', async () => {
    const bot = makeBot();
    const data = {
        dashboard: {
            dailySetPromotions: {
                '20270102': [{ offerId: 'x', complete: true, pointProgressMax: 10 }]
            }
        }
    };
    assert.equal(await new DailySet(bot).run(data), true);
});

test('daily set: pending unsupported activity is not counted as success', async () => {
    const bot = makeBot();
    const data = {
        dashboard: {
            dailySetPromotions: {
                '20270102': [
                    { offerId: 'quiz-1', title: 'Quiz', complete: false, pointProgressMax: 10, promotionType: 'quiz' }
                ]
            }
        }
    };
    assert.equal(await new DailySet(bot).run(data), false);
});

test('claim bonus points: missing claimable_points field returns false', async () => {
    const bot = makeBot();
    bot.nextActions.reportClaimAllPoints = 'action-1';
    bot.browser = {
        func: {
            getDashboardData: async () => ({
                dashboard: {
                    pointClaimCardPromotion: { attributes: {} },
                    userStatus: { availablePoints: 100 }
                }
            }),
            reportServerAction: async () => ({ status: 200, acknowledged: true }),
            getCurrentPoints: async () => 100
        }
    };
    const result = await new ClaimBonusPoints(bot).claimBonusPoints();
    assert.equal(result, false);
    assert.equal(bot.userData.gainedPoints, 0);
});

test('claim bonus points: retry counts only incremental gains (no double counting)', async () => {
    const bot = makeBot();
    bot.nextActions.reportClaimAllPoints = 'action-1';
    bot.userData = { currentPoints: 100, gainedPoints: 0 };
    const dashboards = [
        { dashboard: { pointClaimCardPromotion: { attributes: { claimable_points: 10 } }, userStatus: { availablePoints: 100 } } },
        { dashboard: { pointClaimCardPromotion: { attributes: { claimable_points: 5 } }, userStatus: { availablePoints: 105 } } },
        { dashboard: { pointClaimCardPromotion: { attributes: { claimable_points: 0 } }, userStatus: { availablePoints: 110 } } }
    ];
    let dashboardCalls = 0;
    let claimCalls = 0;
    bot.browser = {
        func: {
            getDashboardData: async () => dashboards[Math.min(dashboardCalls++, dashboards.length - 1)],
            reportServerAction: async () => {
                claimCalls++;
                return { status: 200, acknowledged: true };
            },
            getCurrentPoints: async () => 110
        }
    };
    const result = await new ClaimBonusPoints(bot).claimBonusPoints();
    assert.equal(result, true);
    assert.equal(claimCalls, 2);
    assert.equal(bot.userData.currentPoints, 110);
    assert.equal(bot.userData.gainedPoints, 10);
});
