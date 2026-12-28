import { execFile } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { promisify } from 'node:util'
import ipaddr from 'ipaddr.js'

const run = promisify(execFile)
const maxHops = 24
const cache = new Map()
let activeTrace = false
const hostedStarts = []
const hostedWindow = 60_000
const hostedLimit = 6

function isPublic(ip) {
  return ipaddr.isValid(ip) && ipaddr.process(ip).range() === 'unicast'
}

export function parseTarget(value) {
  const input = typeof value === 'string' ? value.trim() : ''
  if (!input || input.length > 2048) throw new Error('Enter a website or public IPv4 address.')
  const url = new URL(/^[a-z]+:\/\//i.test(input) ? input : 'https://' + input)
  const host = url.hostname.replace(/\.$/, '')
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username || url.password ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host)
  ) throw new Error('Enter a valid website or public IPv4 address.')
  return host
}

export function parseTrace(output) {
  return output.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(.+)$/)
    if (!match || Number(match[1]) > maxHops) return []
    const [, sequence, response] = match
    const ip = response.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)?.[0] ?? null
    const time = response.match(/(<?)\s*(\d+(?:\.\d+)?)\s*ms\b/i)
    return [{
      number: Number(sequence),
      ip,
      latency: time ? Number(time[2]) : null,
      under: Boolean(time?.[1]),
      status: !ip ? 'timeout' : isPublic(ip) ? 'public' : 'private',
    }]
  })
}

async function locate(ip = '') {
  const saved = cache.get(ip)
  if (saved && saved.expires > Date.now()) return saved.result
  try {
    const response = await fetch('https://ipwho.is/' + ip + '?fields=success,ip,city,region,country_code,latitude,longitude', {
      signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return null
    const data = await response.json()
    if (!data.success || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) return null
    const result = {
      ip: data.ip,
      lat: data.latitude,
      lng: data.longitude,
      city: data.city,
      region: data.region,
      country: data.country_code,
    }
    if (cache.size >= 1000) cache.delete(cache.keys().next().value)
    cache.set(ip, { result, expires: Date.now() + (ip ? 3600000 : 300000) })
    return result
  } catch {
    return null
  }
}

async function trace(host, hosted) {
  const started = Date.now()
  let destination
  try {
    destination = (await lookup(host, { family: 4, all: true })).find(({ address }) => isPublic(address))?.address
  } catch {
    throw new Error('That website could not be resolved to an IPv4 address.')
  }
  if (!destination) throw new Error('Enter a website with a public IPv4 address.')

  const windows = process.platform === 'win32'
  const command = windows ? 'tracert.exe' : process.platform === 'darwin' ? '/usr/sbin/traceroute' : 'traceroute'
  const args = windows
    ? ['-4', '-d', '-h', String(maxHops), '-w', '800', destination]
    : hosted
      ? ['-n', '-N', '1', '-q', '1', '-w', '1', '-m', String(maxHops), destination]
      : ['-n', '-I', '-q', '1', '-w', '1', '-m', String(maxHops), destination]
  const options = { timeout: 65000, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }
  const sourceLookup = locate()
  let output
  try {
    output = (await run(command, args, options)).stdout
  } catch (error) {
    if (!hosted && !windows && process.platform !== 'darwin' && error.code !== 'ENOENT' && !error.killed && !parseTrace(error.stdout ?? '').length) {
      try {
        output = (await run(command, args.filter((arg) => arg !== '-I'), options)).stdout
      } catch (fallback) {
        error = fallback
      }
    }
    output ??= error.stdout
    if (!parseTrace(output ?? '').length) {
      if (error.code === 'ENOENT') throw new Error('Install traceroute on the computer running this app and try again.')
      if (error.killed) throw new Error('The trace timed out. Try another website.')
      throw new Error('The system could not run traceroute. Check that your local environment permits network probes.')
    }
  }

  const hops = parseTrace(output)
  if (!hops.length) throw new Error('The system returned no traceroute results.')
  if (hosted && !hops.some((hop) => hop.status === 'public')) {
    throw new Error('No public hops replied to the trace from Render. Try another destination.')
  }
  const addresses = [...new Set(hops.filter((hop) => hop.status === 'public').map((hop) => hop.ip))]
  const locations = new Map(await Promise.all(addresses.map(async (ip) => [ip, await locate(ip)])))
  return {
    host,
    destination,
    source: await sourceLookup ?? (hosted ? { lat: 37.5, lng: -78.8, region: 'Virginia', country: 'US' } : null),
    ...(hosted && { sourceLabel: 'Render · Virginia' }),
    reached: hops.some((hop) => hop.ip === destination),
    duration: Date.now() - started,
    hops: hops
      .filter((hop) => !hosted || hop.status !== 'private')
      .map((hop) => ({ ...hop, location: locations.get(hop.ip) ?? null })),
  }
}

export async function traceMiddleware(req, res, next, { origin } = {}) {
  const url = URL.parse(req.url, 'http://localhost')
  if (url?.pathname !== '/api/trace') return next()
  const hosted = Boolean(origin)
  function send(status, data, headers = {}) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    })
    res.end(JSON.stringify(data))
  }
  const localHosts = ['localhost', '127.0.0.1', '[::1]']
  const host = URL.canParse('http://' + req.headers.host) ? new URL('http://' + req.headers.host).hostname : ''
  if (hosted) {
    res.setHeader('Vary', 'Origin')
    if (req.headers.origin !== origin) {
      return send(403, { error: 'Open Route Atlas on GitHub Pages to run a hosted trace.' })
    }
    res.setHeader('Access-Control-Allow-Origin', origin)
  } else if (!localHosts.includes(host) || req.headers['sec-fetch-site'] === 'cross-site' || req.headers.origin) {
    return send(403, { error: 'Open Route Atlas on the local computer to run a trace.' })
  }
  if (req.method !== 'GET') return send(405, { error: 'Use GET to run a trace.' })
  let target
  try {
    target = parseTarget(url.searchParams.get('target'))
  } catch {
    return send(400, { error: 'Enter a valid website or public IPv4 address.' })
  }
  if (activeTrace) return send(429, { error: 'A trace is already running. Try again when it finishes.' })
  if (hosted) {
    const now = Date.now()
    while (hostedStarts.length && now - hostedStarts[0] >= hostedWindow) hostedStarts.shift()
    if (hostedStarts.length >= hostedLimit) {
      const retryAfter = Math.ceil((hostedStarts[0] + hostedWindow - now) / 1000)
      return send(429, { error: 'The shared tracer has reached its limit. Try again in a minute.' }, { 'Retry-After': retryAfter })
    }
    hostedStarts.push(now)
  }
  activeTrace = true
  try {
    send(200, await trace(target, hosted))
  } catch (error) {
    send(422, { error: error.message })
  } finally {
    activeTrace = false
  }
}
