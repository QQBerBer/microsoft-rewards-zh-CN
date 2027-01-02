import net from 'node:net'
import dns from 'node:dns/promises'

const BLOCKED_HOSTNAMES = new Set([
    'metadata',
    'metadata.google.internal',
    'metadata.goog',
    'metadata.azure.com',
    'metadata.tencentyun.com',
    'instance-data',
    'instance-data.ec2.internal',
    'metadata.oraclecloud.com'
])

function normalizeHostname(hostname: string): string {
    let host = String(hostname || '')
        .trim()
        .toLowerCase()
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
    if (host.endsWith('.')) host = host.slice(0, -1)
    return host
}

function ipv4ToInt(ip: string): number | null {
    const parts = ip.split('.')
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part))) return null
    const parts0 = parts[0]
    const parts1 = parts[1]
    const parts2 = parts[2]
    const parts3 = parts[3]
    if (parts0 === undefined || parts1 === undefined || parts2 === undefined || parts3 === undefined) return null
    const n0 = Number(parts0)
    const n1 = Number(parts1)
    const n2 = Number(parts2)
    const n3 = Number(parts3)
    if ([n0, n1, n2, n3].some(n => n < 0 || n > 255)) return null
    return (((n0 << 24) | (n1 << 16) | (n2 << 8) | n3) >>> 0) >>> 0
}

function isBlockedIpv4(ip: string): boolean {
    const value = ipv4ToInt(ip)
    if (value === null) return false
    const first = (value >>> 24) & 0xff
    const second = (value >>> 16) & 0xff
    if (first === 0) return true
    if (first === 255 && second === 255) return true
    if (first === 169 && second === 254) return true
    if (ip === '100.100.100.200') return true
    if (ip === '192.0.0.192') return true
    return false
}

function extractMappedIpv4(ip: string): string | null {
    const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
    if (dotted && dotted[1]) return dotted[1]
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip)
    if (hex && hex[1] && hex[2]) {
        const hi = parseInt(hex[1], 16)
        const lo = parseInt(hex[2], 16)
        return `${(hi >>> 8) & 255}.${hi & 255}.${(lo >>> 8) & 255}.${lo & 255}`
    }
    return null
}

function isBlockedIpv6(ip: string): boolean {
    const lower = ip.toLowerCase().split('%')[0] ?? ''
    if (lower === '::') return true
    const mapped = extractMappedIpv4(lower)
    if (mapped && isBlockedIpv4(mapped)) return true
    const firstHextet = lower.split(':')[0] ?? ''
    if (/^fe[89ab][0-9a-f]$/.test(firstHextet)) return true
    if (lower === 'fd00:ec2::254' || lower.startsWith('fd00:ec2::')) return true
    return false
}

export function isBlockedOutboundIp(ip: string): boolean {
    const clean = String(ip || '').split('%')[0] ?? ''
    const family = net.isIP(clean)
    if (family === 4) return isBlockedIpv4(clean)
    if (family === 6) return isBlockedIpv6(clean)
    return false
}

export function isBlockedOutboundHost(hostname: string): boolean {
    const host = normalizeHostname(hostname)
    if (!host) return false
    if (net.isIP(host)) return isBlockedOutboundIp(host)
    if (BLOCKED_HOSTNAMES.has(host)) return true
    if (host.endsWith('.metadata.google.internal')) return true
    return false
}

export function assertSafeOutboundUrlString(value: string): URL {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new Error('Webhook URL 格式无效。')
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Webhook URL 仅允许 http 或 https。')
    }
    if (isBlockedOutboundHost(url.hostname)) {
        throw new Error(`Webhook URL 指向被拦截的元数据或链路本地地址：${url.hostname}`)
    }
    return url
}

export async function assertSafeResolvedWebhookUrl(value: string): Promise<URL> {
    const url = assertSafeOutboundUrlString(value)
    const host = normalizeHostname(url.hostname)
    if (net.isIP(host)) return url
    try {
        const results = await dns.lookup(host, { all: true, verbatim: true })
        for (const result of results || []) {
            if (isBlockedOutboundIp(result.address)) {
                throw new Error(`Webhook 主机 ${host} 解析到被拦截的元数据或链路本地地址。`)
            }
        }
    } catch (error) {
        if (error instanceof Error && error.message.includes('解析到被拦截')) throw error
        // 普通 DNS 解析失败交给实际请求报错，不在本地吞掉网络故障。
    }
    return url
}
