import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, ChevronDown, CircleHelp, Globe2, LoaderCircle, MapPin, Route, X } from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import Globe from './Globe'
import { sample } from './sample'
import './styles.css'

const examples = ['github.com', 'wikipedia.org']
const pagesBuild = import.meta.env.MODE === 'pages'
const hostedApi = pagesBuild ? import.meta.env.VITE_TRACE_API_URL : ''
const pagesDemo = pagesBuild && !hostedApi
const localSetup = 'https://github.com/DaveSeidman/tracer#run-locally'

function latency(hop) {
  if (hop?.latency == null) return '—'
  return `${hop.under ? '<' : ''}${Number(hop.latency.toFixed(1))} ms`
}

function hopLocation(hop) {
  if (hop.status === 'private') return 'Private network'
  if (!hop.location) return 'Location unavailable'
  const { city, region, country } = hop.location
  return [city || region, country].filter(Boolean).join(', ') || 'Approximate location'
}

function groupHops(replies) {
  const groups = new Map()
  for (const hop of replies) {
    const location = hop.location
    const key = location?.city
      ? JSON.stringify([location.city, location.region, location.country].map((part) => part?.trim().toLowerCase()))
      : location ? JSON.stringify([location.lat, location.lng]) : hop.number
    if (!groups.has(key)) groups.set(key, { key, hops: [] })
    groups.get(key).hops.push(hop)
  }
  return [...groups.values()]
}

function HopRow({ hop, selected, isDestination, showLocation = true, onSelect }) {
  return (
    <button
      type="button"
      data-hop={hop.number}
      aria-pressed={selected === hop.number}
      className={`hop ${hop.location ? 'mapped' : ''} ${isDestination ? 'target' : ''}`}
      onClick={() => onSelect(hop.number)}
    >
      <span className="hop-number">{String(hop.number).padStart(2, '0')}</span>
      <span className="hop-info">
        {showLocation && <span className="hop-location">{hopLocation(hop)}</span>}
        <span className="hop-ip">{hop.ip}</span>
      </span>
      <span className="hop-latency">{latency(hop)}</span>
    </button>
  )
}

async function requestTrace(target) {
  const endpoint = (hostedApi || '') + '/api/trace?target=' + encodeURIComponent(target)
  const signal = AbortSignal.timeout(hostedApi ? 110_000 : 75_000)
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(endpoint, { signal })
      if (hostedApi && ([502, 503, 504].includes(response.status) ||
          !response.headers.get('content-type')?.includes('application/json'))) {
        throw new TypeError('Hosted service is warming up.')
      }
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The trace could not be completed.')
      return data
    } catch (error) {
      const transient = error instanceof TypeError || signal.aborted
      if (!hostedApi || !transient) throw error
      if (attempt >= 6 || signal.aborted) {
        throw new Error('The hosted tracer did not respond. Try again in a moment.')
      }
      await new Promise((resolve) => setTimeout(resolve, 10_000))
    }
  }
}

function App() {
  const [target, setTarget] = useState('')
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState(null)
  const [expandedLocations, setExpandedLocations] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const search = useRef(null)
  const exampleButton = useRef(null)
  const hopList = useRef(null)
  const pendingHop = useRef(null)
  const started = useRef(false)
  const replies = result?.hops.filter((hop) => hop.ip) ?? []
  const destination = replies.find((hop) => hop.ip === result?.destination)
  const lastReply = replies.findLast((hop) => hop.latency != null)
  const groups = groupHops(replies)

  useEffect(() => {
    if (pendingHop.current === null) return
    hopList.current?.querySelector('[data-hop="' + pendingHop.current + '"]')
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    pendingHop.current = null
  }, [expandedLocations, selected])

  async function runTrace(event) {
    event.preventDefault()
    const value = target.trim()
    if (started.current) return
    if (!value) {
      setError('Enter a website to trace.')
      search.current?.focus()
      return
    }
    started.current = true
    setBusy(true)
    setError('')
    try {
      setResult(await requestTrace(value))
      setSelected(null)
      setExpandedLocations(new Set())
      hopList.current?.scrollTo({ top: 0 })
    } catch (failure) {
      setError(failure.message || 'The trace service is unavailable.')
    } finally {
      started.current = false
      setBusy(false)
    }
  }

  function showExample() {
    setResult(sample)
    setTarget(sample.host)
  }

  function selectHop(number) {
    setSelected((previous) => previous === number ? null : number)
  }

  function selectFromMap(number) {
    if (number !== 0) {
      const group = groups.find(({ hops }) => hops.some((hop) => hop.number === number))
      if (group?.hops.length > 1 && !expandedLocations.has(group.key)) {
        setExpandedLocations((previous) => new Set(previous).add(group.key))
      }
      pendingHop.current = number
    }
    selectHop(number)
  }

  function toggleLocation(key) {
    setExpandedLocations((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <>
      <Globe result={result} selected={selected} onSelect={selectFromMap} />
      <div className="app">
        <header className="header">
          <a className="brand" href={import.meta.env.BASE_URL} aria-label="Trace Route home">
            <span className="brand-icon"><Route size={19} strokeWidth={2.2} /></span>
            <span>Trace Route</span>
          </a>
          <button className="about" type="button" onClick={() => dialog.current.showModal()}>
            <CircleHelp size={16} /> <span>How it works</span>
          </button>
        </header>

        <main>
          <section className="intro" aria-labelledby="intro-title">
            <h1 id="intro-title" className="visually-hidden">Trace Route</h1>
            {pagesDemo ? (
              <>
                <p>Explore an example network route on the 3D globe.</p>
                <div className="demo-actions">
                  <button ref={exampleButton} className="trace-button" type="button" onClick={showExample}>
                    <span>Show example route</span><ArrowRight size={18} />
                  </button>
                  <a href={localSetup}>Run live traces locally</a>
                </div>
              </>
            ) : <>
              <p>{hostedApi ? 'Trace a website from Render’s Virginia network.' : 'See the path from your computer to any website.'}</p>
              <form className="search" onSubmit={runTrace} aria-busy={busy}>
                <Globe2 className="search-icon" size={21} strokeWidth={1.7} aria-hidden="true" />
                <input
                  ref={search}
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={2048}
                  aria-label="Website URL"
                  aria-describedby={error ? 'trace-error' : undefined}
                  placeholder="Enter a website URL"
                  value={target}
                  onChange={(event) => {
                    setTarget(event.target.value)
                    if (error) setError('')
                  }}
                />
                <button className="trace-button" type="submit" disabled={busy}>
                  {busy ? <><span>Tracing</span><LoaderCircle size={17} className="spinner" /></> : <><span>Trace route</span><ArrowRight size={18} /></>}
                </button>
              </form>
              {error
                ? <p className="trace-error" role="alert" id="trace-error">{error}</p>
                : busy
                  ? <p className="trace-progress" role="status">{hostedApi
                    ? 'Waiting for hops. The shared tracer may need a minute to wake up.'
                    : 'Waiting for network hops. This can take up to a minute.'}</p>
                  : <div className="examples">
                      <span>Try</span>
                      {examples.map((host) => (
                        <button type="button" key={host} onClick={() => {
                          setTarget(host)
                          search.current?.focus()
                        }}>{host}</button>
                      ))}
                      {!result && <button type="button" onClick={showExample}>Example route</button>}
                    </div>}
            </>}
          </section>

          {result && <>
            <div className="workspace">
              <section className="route-panel" aria-label="Route details" aria-live="polite">
                <div className="route-heading">
                  <div className="route-title">
                    <h2>Route details</h2>
                    <span className={`route-badge ${!result.example ? 'live' : ''}`}>{result.example ? 'Example' : result.reached ? 'Completed' : 'Partial'}</span>
                    <button className="clear-route" type="button" title="Clear route" aria-label="Clear route" onClick={() => {
                      setResult(null)
                      setSelected(null)
                      setExpandedLocations(new Set())
                      if (pagesDemo) exampleButton.current?.focus()
                      else search.current?.focus()
                    }}><X size={15} /></button>
                  </div>
                  <div className="route-host" title={result.host}>{result.host}</div>
                </div>
                <div className="route-stats">
                  <div><span>REPLIES</span><strong>{replies.length}</strong></div>
                  <div><span>{destination ? 'DESTINATION RTT' : 'LAST REPLY RTT'}</span><strong>{latency(destination ?? lastReply)}</strong></div>
                </div>
                <div className="table-labels" aria-hidden="true"><span>HOP / LOCATION</span><span>RTT</span></div>
                {replies.length === 0 && <p className="route-note">No hops replied to this trace.</p>}
                <ol className="hop-list" ref={hopList}>
                  {groups.map(({ key, hops }) => {
                    const [first] = hops
                    const expanded = expandedLocations.has(key)
                    const groupId = 'location-hops-' + first.number
                    const renderHop = (hop, showLocation) => (
                      <HopRow
                        hop={hop}
                        selected={selected}
                        isDestination={hop.ip === result.destination}
                        showLocation={showLocation}
                        onSelect={selectHop}
                      />
                    )
                    return (
                      <li key={key}>
                        {hops.length === 1 ? renderHop(first, true) : (
                          <>
                            <button
                              type="button"
                              className="hop hop-group"
                              aria-expanded={expanded}
                              aria-controls={groupId}
                              onClick={() => toggleLocation(key)}
                            >
                              <span className="hop-number"><MapPin size={12} aria-hidden="true" /></span>
                              <span className="hop-info">
                                <span className="hop-location">{hopLocation(first)}</span>
                                <span className="hop-ip">{hops.length} IP hops</span>
                              </span>
                              <ChevronDown size={14} className="hop-group-chevron" aria-hidden="true" />
                            </button>
                            <ol className="hop-children" id={groupId} hidden={!expanded}>
                              {hops.map((hop) => <li key={hop.number}>{renderHop(hop, false)}</li>)}
                            </ol>
                          </>
                        )}
                      </li>
                    )
                  })}
                </ol>
                {replies.length > 0 && !result.example && !result.reached && <p className="route-note">The destination didn’t reply to the trace.</p>}
              </section>
            </div>

            <footer className="footer">IP locations are approximate.</footer>
          </>}
        </main>

        <dialog ref={dialog} className="about-dialog" onClick={(event) => { if (event.target === event.currentTarget) dialog.current.close() }}>
          <div>
            <button className="dialog-close" type="button" onClick={() => dialog.current.close()} aria-label="Close"><X size={20} /></button>
            <h2>How it works</h2>
            {pagesBuild && <p>{hostedApi ? 'Live probes start in Render’s Virginia region.' : 'This demo uses an illustrative route.'} <a href={localSetup}>Run Trace Route locally</a> to trace from your own computer.</p>}
            <p>Each hop is a device that replied along the path. RTT is the round-trip time for that reply.</p>
            <p>The globe uses approximate locations from <a href="https://ipwho.is/" target="_blank" rel="noreferrer">IP Whois</a> for public IPs and your internet connection. The list shows responding hops, including private addresses and replies without a mapped location.</p>
            <p>The arrows and moving dot follow the outbound probes from the trace origin to the destination IP. Drag to rotate, use the zoom buttons, and select a marker or hop to highlight it. Dashed lines estimate the path across hops with no mapped location. The lines connect known points along the globe’s surface.</p>
          </div>
        </dialog>
      </div>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
