import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { httpRequest } = require('../../dist/util/Http.js')

test('Webhook 请求不跟随重定向且不重试 3xx', async () => {
    let hits = 0
    const server = http.createServer((req, res) => {
        hits += 1
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' })
        res.end()
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    try {
        await assert.rejects(
            () =>
                httpRequest({
                    url: `http://127.0.0.1:${port}/hook`,
                    method: 'POST',
                    data: 'test',
                    redirect: 'manual',
                    retries: 3
                }),
            err => (err?.status === 302 || err?.response?.status === 302)
        )
        assert.equal(hits, 1)
    } finally {
        await new Promise(resolve => server.close(resolve))
    }
})
