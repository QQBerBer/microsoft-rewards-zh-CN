// 最小回归测试：运行台账（run-ledger）的 fail-closed、损坏备份与文件锁行为。
// 依赖 `npm run build` 生成的 dist/util/DailyLedger.js。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DailyLedger } = require('../../dist/util/DailyLedger.js');

function makeTempDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'rewards-ledger-test-'));
}

test('ledger: records categories per account and day', () => {
    const dir = makeTempDir();
    const ledger = new DailyLedger(dir);
    assert.equal(ledger.isHealthy(), true);
    assert.equal(ledger.isCategoryDone('a@example.com', 'dailySet', '20270102'), false);
    ledger.markCategory('a@example.com', 'dailySet', '20270102', { points: 30 });
    assert.equal(ledger.isCategoryDone('a@example.com', 'dailySet', '20270102'), true);
    assert.equal(ledger.isCategoryDone('b@example.com', 'dailySet', '20270102'), false);
    assert.equal(ledger.isCategoryDone('a@example.com', 'dailySet', '20270103'), false);
    // 重新加载文件后仍然存在
    const again = new DailyLedger(dir);
    assert.equal(again.isHealthy(), true);
    assert.equal(again.isCategoryDone('a@example.com', 'dailySet', '20270102'), true);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('ledger: corrupt JSON is fail-closed, backed up, and never overwritten', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'run-ledger.json');
    const broken = '{"version":1,"days":{'; // 截断的 JSON
    fs.writeFileSync(file, broken);
    const ledger = new DailyLedger(dir);
    assert.equal(ledger.isHealthy(), false);
    assert.ok(ledger.getCorruptReason());
    const backup = ledger.getCorruptBackupPath();
    assert.ok(backup && fs.existsSync(backup));
    assert.equal(fs.readFileSync(backup, 'utf8'), broken);
    assert.throws(() => ledger.markCategory('a@example.com', 'dailySet', '20270102', {}), /corrupt/i);
    assert.throws(() => ledger.recordRun('a@example.com', '20270102', { source: 'manual', forced: false }), /corrupt/i);
    assert.throws(() => ledger.appendAudit({ type: 'test' }), /corrupt/i);
    // 原文件内容保持不变（坏文件保留给用户排查）
    assert.equal(fs.readFileSync(file, 'utf8'), broken);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('ledger: unexpected schema is also treated as corrupt', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'run-ledger.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, days: 'oops' }));
    const ledger = new DailyLedger(dir);
    assert.equal(ledger.isHealthy(), false);
    assert.match(String(ledger.getCorruptReason()), /schema/i);
    assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify({ version: 1, days: 'oops' }));
    fs.rmSync(dir, { recursive: true, force: true });
});

test('ledger: stale lock is reclaimed and removed', () => {
    const dir = makeTempDir();
    const ledger = new DailyLedger(dir);
    const lock = path.join(dir, 'run-ledger.json.lock');
    fs.writeFileSync(lock, 'stale');
    const past = new Date(Date.now() - 20000);
    fs.utimesSync(lock, past, past);
    ledger.markCategory('a@example.com', 'dailySet', '20270102', {});
    assert.equal(ledger.isCategoryDone('a@example.com', 'dailySet', '20270102'), true);
    assert.equal(fs.existsSync(lock), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('ledger: fresh lock held by another process causes a timeout error instead of lost updates', async () => {
    const dir = makeTempDir();
    const ledger = new DailyLedger(dir);
    const lock = path.join(dir, 'run-ledger.json.lock');
    fs.writeFileSync(lock, 'held');
    const started = Date.now();
    assert.throws(() => ledger.markCategory('a@example.com', 'dailySet', '20270102', {}), /Timed out waiting for ledger lock/);
    assert.ok(Date.now() - started >= 4500);
    assert.equal(ledger.isCategoryDone('a@example.com', 'dailySet', '20270102'), false);
    fs.rmSync(dir, { recursive: true, force: true });
});
