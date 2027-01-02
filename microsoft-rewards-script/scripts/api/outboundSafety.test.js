import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
    assertSafeOutboundUrlString,
    isBlockedOutboundHost,
    isBlockedOutboundIp
} = require('../../dist/util/OutboundSafety.js')

test('Webhook 拦截元数据与链路本地地址', () => {
    for (const host of [
        '169.254.169.254',
        'metadata.google.internal',
        '100.100.100.200',
        '192.0.0.192',
        'fd00:ec2::254',
        'fe80::1',
        '::ffff:169.254.169.254'
    ]) {
        assert.equal(isBlockedOutboundHost(host), true, `应拦截 ${host}`)
    }
    assert.equal(isBlockedOutboundIp('169.254.169.254'), true)
    assert.throws(() => assertSafeOutboundUrlString('http://169.254.169.254/latest/meta-data'), /拦截/)
    assert.throws(() => assertSafeOutboundUrlString('ftp://example.com/hook'), /http/)
})

test('Webhook 保留常规公网地址', () => {
    for (const url of [
        'https://discord.com/api/webhooks/123/abc',
        'https://ntfy.sh/my-topic',
        'https://hooks.example.com/notify'
    ]) {
        assert.doesNotThrow(() => assertSafeOutboundUrlString(url), `不应拦截 ${url}`)
    }
})
