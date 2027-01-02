import fs from 'node:fs'
import path from 'node:path'

export { envBool, envInt, envStr } from '../env.js'

export function log(level, ...args) {
    const lvl = typeof level === 'string' ? level.toUpperCase() : 'INFO'
    const line = `[api] [${lvl}]`
    if (lvl === 'ERROR') return console.error(line, ...args)
    if (lvl === 'WARN') return console.warn(line, ...args)
    return console.log(line, ...args)
}

export function parseArgs(argv = process.argv.slice(2), { boolean = [] } = {}) {
    const args = { _: [] }
    const booleanOptions = new Set(boolean)

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]

        if (arg === '--') {
            args._.push(...argv.slice(i + 1))
            break
        }
        if (!arg.startsWith('-') || arg === '-') {
            args._.push(arg)
            continue
        }

        const option = arg.replace(/^-+/, '')
        const equalsIndex = option.indexOf('=')
        const key = equalsIndex === -1 ? option : option.slice(0, equalsIndex)

        if (!key) {
            args._.push(arg)
        } else if (equalsIndex !== -1) {
            args[key] = option.slice(equalsIndex + 1)
        } else if (booleanOptions.has(key)) {
            args[key] = true
        } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
            args[key] = argv[++i]
        } else {
            args[key] = true
        }
    }
    return args
}

export function findUnknownOptions(args, allowedOptions) {
    const allowed = new Set(allowedOptions)
    return Object.keys(args).filter(key => key !== '_' && !allowed.has(key))
}

export function getProjectRoot(startDir) {
    let dir = startDir
    let nearestPackageDir = null
    while (dir !== path.parse(dir).root) {
        const packagePath = path.join(dir, 'package.json')
        if (fs.existsSync(packagePath)) {
            nearestPackageDir ??= dir
            try {
                const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
                if (typeof pkg.name === 'string' && pkg.name.trim()) return dir
            } catch {}
        }
        dir = path.dirname(dir)
    }
    if (nearestPackageDir) return nearestPackageDir
    throw new Error('Could not locate project root (package.json not found).')
}

export function loadEnvFile(projectRoot) {
    const candidates = [
        path.resolve(process.cwd(), '.env'),
        path.join(projectRoot, '.env'),
        path.join(projectRoot, 'dist', '.env')
    ]
    const envFile = candidates.find(p => fs.existsSync(p))
    if (!envFile) return null

    const raw = fs.readFileSync(envFile, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq === -1) continue
        const key = trimmed.slice(0, eq).trim()
        let value = trimmed.slice(eq + 1).trim()
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1)
        }
        if (process.env[key] === undefined) process.env[key] = value
    }
    return envFile
}

export function loadConfigSafe(projectRoot) {
    const candidates = [
        path.join(projectRoot, 'config.json'),
        path.join(projectRoot, 'dist', 'config.json'),
        path.join(projectRoot, 'src', 'config.json'),
        path.resolve(process.cwd(), 'config.json')
    ]
    for (const p of candidates) {
        if (!fs.existsSync(p)) continue
        try {
            return { data: JSON.parse(fs.readFileSync(p, 'utf8')), path: p }
        } catch (error) {
            return { data: null, path: p, error: error instanceof Error ? error.message : String(error) }
        }
    }
    return null
}

/**
 * Config redaction is allowlist-based (default-deny): only fields explicitly
 * known to be non-sensitive are returned in clear text; every other leaf
 * (including any future fields) is masked as ***REDACTED***.
 */
const MASK = '***REDACTED***'

const PUBLIC_TOP_LEVEL_PRIMITIVES = new Set([
    'sessionPath',
    'headless',
    'clusters',
    'errorDiagnostics',
    'ensureStreakProtection',
    'autoClaimPunchcardRewards',
    'continueOnBotWarning',
    'contintueOnBotWarning',
    'botWarningCooldownDays',
    'skipNonPointTasks',
    'extraOffersDryRun',
    'searchOnBingLocalQueries',
    'globalTimeout',
    'debugLogs'
])

const PUBLIC_DELAY_KEYS = new Set(['min', 'max'])

const PUBLIC_SEARCH_SETTING_PRIMITIVES = new Set([
    'scrollRandomResults',
    'clickRandomResults',
    'runOnZeroPoints',
    'maxBonusSearches',
    'parallelSearching',
    'clusterSearch',
    'searchResultVisitTime'
])

const PUBLIC_SEARCH_SETTING_ARRAYS = new Set(['queryEngines'])
const PUBLIC_LOG_FILTER_FIELDS = new Set(['enabled', 'mode', 'levels', 'keywords', 'regexPatterns'])
const PUBLIC_WEBHOOK_NON_SECRET_FIELDS = new Set(['enabled', 'title', 'tags', 'priority'])

function isLogFilterPath(segments) {
    if (segments[0] === 'consoleLogFilter') return segments.length === 2 && PUBLIC_LOG_FILTER_FIELDS.has(segments[1])
    if (segments[0] === 'webhook' && segments[1] === 'webhookLogFilter') {
        return segments.length === 3 && PUBLIC_LOG_FILTER_FIELDS.has(segments[2])
    }
    return false
}

function isPublicConfigLeaf(segments, value) {
    if (!segments.length) return false
    const [head, second, third] = segments

    // Only primitives (or allowlisted string arrays) are ever returned in the clear.
    if (Array.isArray(value)) {
        const allStrings = value.every(item => typeof item === 'string')
        if (!allStrings) return false
        if (segments.length === 1) return false
        if (segments.length === 2) {
            if (head === 'searchSettings' && PUBLIC_SEARCH_SETTING_ARRAYS.has(second)) return true
            if (head === 'consoleLogFilter' && (second === 'levels' || second === 'keywords' || second === 'regexPatterns'))
                return true
        }
        if (segments.length === 3 && head === 'webhook' && second === 'webhookLogFilter') {
            return third === 'levels' || third === 'keywords' || third === 'regexPatterns'
        }
        if (segments.length === 3 && head === 'webhook' && second === 'ntfy' && third === 'tags') return true
        return false
    }

    if (typeof value === 'object' && value !== null) return false // objects are traversed by caller

    if (segments.length === 1) return PUBLIC_TOP_LEVEL_PRIMITIVES.has(head) && typeof value !== 'object'
    if (segments.length === 2) {
        if (head === 'accountDelay') return PUBLIC_DELAY_KEYS.has(second)
        if (head === 'workers' || head === 'activities' || head === 'experimental') return typeof value === 'boolean'
        if (head === 'searchSettings') return PUBLIC_SEARCH_SETTING_PRIMITIVES.has(second) && typeof value !== 'object'
        if (head === 'proxy') return (second === 'queryEngine' || second === 'ignoreCertificateErrors') && typeof value === 'boolean'
        if (head === 'consoleLogFilter') return PUBLIC_LOG_FILTER_FIELDS.has(second) && typeof value !== 'object'
        return false
    }
    if (segments.length === 3) {
        if (head === 'searchSettings' && (second === 'searchDelay' || second === 'readDelay')) {
            return PUBLIC_DELAY_KEYS.has(third) && typeof value !== 'object'
        }
        if (head === 'consoleLogFilter') return PUBLIC_LOG_FILTER_FIELDS.has(second) && typeof value !== 'object' // unreachable depth guard
        if (head === 'webhook') {
            if (second === 'webhookLogFilter') return PUBLIC_LOG_FILTER_FIELDS.has(third) && typeof value !== 'object'
            if (second === 'discord' || second === 'ntfy' || second === 'telegram') {
                return PUBLIC_WEBHOOK_NON_SECRET_FIELDS.has(third) && typeof value !== 'object'
            }
        }
        return false
    }
    return false
}

function redactValue(value, segments) {
    if (Array.isArray(value)) {
        if (isPublicConfigLeaf(segments, value)) return [...value]
        return MASK
    }
    if (value && typeof value === 'object') {
        const out = {}
        for (const [key, item] of Object.entries(value)) {
            out[key] = redactValue(item, [...segments, key])
        }
        // Unknown empty objects are harmless; unknown non-empty branches are masked leaf by leaf.
        return out
    }
    return isPublicConfigLeaf(segments, value) ? value : MASK
}

export function redactSecrets(config) {
    if (!config || typeof config !== 'object') return config
    return redactValue(structuredClone(config), [])
}
