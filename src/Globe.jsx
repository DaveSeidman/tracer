import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Line, MeshTransmissionMaterial, OrbitControls } from '@react-three/drei'
import { geoEquirectangular, geoPath } from 'd3-geo'
import { CircleHelp, Crosshair, Minus, Plus, ScanLine, Square } from 'lucide-react'
import { CanvasTexture, Quaternion, RepeatWrapping, Spherical, SRGBColorSpace, Vector3 } from 'three'
import { feature } from 'topojson-client'
import atlas from 'world-atlas/land-110m.json'

const radius = 1.65
const toRadians = Math.PI / 180
const land = feature(atlas, atlas.objects.land)
const defaultView = { lat: 23, lng: -88 }
const cameraDistance = 6.75
const idleRotationSpeed = 2 * toRadians
const zoomResumeDelay = 1800
const momentumEase = 0.52
const followMinAngle = 0.55
const followLeadIn = 1.15
const followFinish = 0.85

function pauseAfterZoom(rotation) {
  rotation.azimuthSpeed = 0
  rotation.polarSpeed = 0
  rotation.resumeAt = performance.now() + zoomResumeDelay
}

function vector({ lat, lng }, distance = radius) {
  const parallel = lat * toRadians
  const meridian = lng * toRadians
  return new Vector3(
    distance * Math.cos(parallel) * Math.sin(meridian),
    distance * Math.sin(parallel),
    distance * Math.cos(parallel) * Math.cos(meridian),
  )
}

function makeLandMask() {
  const canvas = document.createElement('canvas')
  const width = canvas.width = 4096
  const height = canvas.height = 2048
  const context = canvas.getContext('2d')
  const projection = geoEquirectangular()
    .scale(width / (2 * Math.PI))
    .translate([width / 2, height / 2])
    .precision(0.2)

  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  context.beginPath()
  geoPath(projection, context)(land)
  context.fillStyle = '#fff'
  context.fill()

  const mask = new CanvasTexture(canvas)
  mask.wrapS = RepeatWrapping
  mask.offset.x = 0.25
  mask.anisotropy = 4
  return mask
}

function makeHoneycombTexture() {
  const canvas = document.createElement('canvas')
  const width = canvas.width = 128
  const height = canvas.height = 256
  const context = canvas.getContext('2d')
  const hexRadius = width / Math.sqrt(3)
  const rowSpacing = hexRadius * 1.5

  context.fillStyle = 'rgba(61, 115, 130, 0.30)'
  context.fillRect(0, 0, width, height)
  context.scale(1, height / (2 * rowSpacing))
  context.beginPath()
  // Draw over the edges of this repeat so linework wraps in both directions.
  for (let row = -1; row <= 2; row += 1) {
    const y = row * rowSpacing
    for (let column = -1; column <= 1; column += 1) {
      const x = (column + (row & 1) / 2) * width
      // Adjacent tiles supply the other three edges.
      for (let corner = 0; corner <= 3; corner += 1) {
        const angle = (30 + 60 * corner) * toRadians
        const point = [x + Math.cos(angle) * hexRadius, y + Math.sin(angle) * hexRadius]
        if (corner === 0) context.moveTo(...point)
        else context.lineTo(...point)
      }
    }
  }
  context.strokeStyle = 'rgba(128, 188, 201, 0.72)'
  context.lineWidth = 8
  context.stroke()

  const columns = 280
  const pattern = new CanvasTexture(canvas)
  pattern.wrapS = pattern.wrapT = RepeatWrapping
  pattern.repeat.set(columns, Math.round(columns / (2 * Math.sqrt(3))))
  pattern.colorSpace = SRGBColorSpace
  pattern.anisotropy = 8
  return pattern
}

let geography
function getGeography() {
  if (geography) return geography
  const borders = []
  const polygons = land.features.flatMap(({ geometry }) =>
    geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates],
  )
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i += 1) {
        const [a, b] = [ring[i - 1], ring[i]].map(([lng, lat]) => vector({ lat, lng }, radius + 0.004))
        if (a.distanceTo(b) < 0.3) borders.push(...a, ...b)
      }
    }
  }
  const grid = []
  for (let lat = -60; lat <= 60; lat += 15) {
    for (let lng = -180; lng < 180; lng += 3) {
      grid.push(...vector({ lat, lng }, radius + 0.003), ...vector({ lat, lng: lng + 3 }, radius + 0.003))
    }
  }
  for (let lng = -180; lng < 180; lng += 15) {
    for (let lat = -90; lat < 90; lat += 3) {
      grid.push(...vector({ lat, lng }, radius + 0.003), ...vector({ lat: lat + 3, lng }, radius + 0.003))
    }
  }
  geography = {
    landMask: makeLandMask(),
    honeycomb: makeHoneycombTexture(),
    borders: new Float32Array(borders),
    grid: new Float32Array(grid),
  }
  return geography
}

function surfacePath(a, b) {
  const origin = vector(a, 1)
  const end = vector(b, 1)
  const angle = origin.angleTo(end)
  if (angle < 0.001) return null
  const axis = origin.clone().cross(end)
  if (axis.lengthSq() < 1e-10) {
    axis.crossVectors(origin, Math.abs(origin.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0))
  }
  axis.normalize()
  // Match the globe's curvature, with just enough clearance for the line to render above the land.
  const pathRadius = radius + 0.017
  return Array.from({ length: 49 }, (_, index) =>
    origin.clone().applyAxisAngle(axis, angle * index / 48).multiplyScalar(pathRadius),
  )
}

function Geometry({ position }) {
  return (
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[position, 3]} />
    </bufferGeometry>
  )
}

function viewPosition(result, markers) {
  if (result?.example || !markers.length) return vector(defaultView, cameraDistance)
  const start = vector(markers[0], 1)
  const end = vector(markers.at(-1), 1)
  const center = start.clone().add(end)
  if (center.lengthSq() < 0.0625) {
    if (markers.length > 2) return vector(markers[Math.floor(markers.length / 2)], cameraDistance)
    return start.setLength(cameraDistance)
  }
  return center.setLength(cameraDistance)
}

function pathArrow(points) {
  const tip = points[29]
  const along = tip.clone().sub(points[28]).normalize()
  const side = tip.clone().normalize().cross(along)
  const tail = tip.clone().addScaledVector(along, -0.033)
  return [tail.clone().addScaledVector(side, 0.017), tip, tail.clone().addScaledVector(side, -0.017)]
}

function RoutePulse({ segments, allowMotion, following, stopFollowing, controls }) {
  const pulse = useRef(null)
  const elapsed = useRef(0)
  const { camera, invalidate } = useThree()
  const turn = useMemo(() => new Quaternion(), [])
  const neutralTurn = useMemo(() => new Quaternion(), [])
  const cameraDirection = useMemo(() => new Vector3(), [])
  const packetDirection = useMemo(() => new Vector3(), [])
  const trail = useMemo(() => segments.map(({ points, angle }) => ({
    points,
    duration: Math.max(0.32, angle * 3),
  })), [segments])
  const duration = trail.reduce((total, segment) => total + segment.duration, 0)

  useEffect(() => {
    elapsed.current = 0
    invalidate()
  }, [trail, invalidate])

  useEffect(() => {
    elapsed.current = following ? -followLeadIn : Math.max(0, elapsed.current)
    invalidate()
  }, [following, invalidate])

  useFrame((_, delta) => {
    if (!pulse.current) return
    if (!allowMotion || !duration) {
      pulse.current.visible = false
      return
    }

    const dt = Math.min(delta, 0.05)
    elapsed.current += dt
    if (!following) elapsed.current %= duration + 0.7
    let position = following ? Math.max(0, Math.min(duration, elapsed.current)) : elapsed.current
    const segment = trail.find((candidate, index) => {
      if (position < candidate.duration || (following && index === trail.length - 1)) return true
      position -= candidate.duration
      return false
    })
    pulse.current.visible = Boolean(segment)
    if (segment) {
      const last = segment.points.length - 1
      const index = Math.min(last, (position / segment.duration) * last)
      const lower = Math.floor(index)
      pulse.current.position.lerpVectors(segment.points[lower], segment.points[Math.min(lower + 1, last)], index - lower)
    }

    const orbit = controls.current
    if (following && segment && orbit) {
      cameraDirection.copy(camera.position).sub(orbit.target)
      const distance = cameraDirection.length()
      cameraDirection.normalize()
      packetDirection.copy(pulse.current.position).normalize()
      turn.setFromUnitVectors(cameraDirection, packetDirection)
      turn.slerp(neutralTurn, Math.exp(-dt / 0.26))
      camera.position.copy(cameraDirection.applyQuaternion(turn).multiplyScalar(distance).add(orbit.target))
      orbit.update()
      if (elapsed.current >= duration + followFinish) stopFollowing()
    }
    invalidate()
  }, -0.5)

  return (
    <mesh ref={pulse} visible={false} renderOrder={13}>
      <sphereGeometry args={[0.022, 12, 8]} />
      <meshBasicMaterial color="#abc4ff" toneMapped={false} transparent depthWrite={false} />
    </mesh>
  )
}

function Earth({ result, selected, markers, markerLayer, controls, rotation, segments, allowMotion, following, stopFollowing }) {
  const { landMask, honeycomb, borders, grid } = useMemo(getGeography, [])
  const { camera, invalidate, size } = useThree()
  const projected = useMemo(() => new Vector3(), [])
  const spherical = useMemo(() => new Spherical(), [])

  useEffect(() => {
    invalidate()
  }, [allowMotion, invalidate])

  useEffect(() => {
    if (!size.width || !size.height) return
    const mobile = size.width <= 740
    const verticalOffset = size.height * (mobile ? 0.06 : 0.11)
    camera.zoom = Math.min(mobile ? 1 : 0.88, size.width / (size.height * 0.93))
    camera.setViewOffset(size.width, size.height, 0, -verticalOffset, size.width, size.height)
    invalidate()
  }, [camera, invalidate, size.width, size.height])

  useEffect(() => {
    if (!result) return
    rotation.current.azimuthSpeed = 0
    rotation.current.polarSpeed = 0
    rotation.current.resumeAt = 0
    camera.position.copy(viewPosition(result, markers))
    controls.current?.update()
    invalidate()
  }, [result, markers, camera, controls, rotation, invalidate])

  useEffect(() => {
    const marker = markers.find(({ number }) => number === selected)
    if (marker) {
      stopFollowing()
      const direction = vector(marker, 1)
      if (camera.position.clone().normalize().dot(direction) < 0.45) {
        camera.position.copy(direction.multiplyScalar(camera.position.length()))
        controls.current?.update()
        invalidate()
      }
    }
  }, [selected, markers, camera, controls, invalidate, stopFollowing])

  function startOrbit() {
    stopFollowing()
    const orbit = controls.current
    const movement = rotation.current
    if (!orbit) return
    movement.gesture = {
      azimuth: orbit.getAzimuthalAngle(),
      polar: orbit.getPolarAngle(),
      time: performance.now(),
      lastMotion: null,
    }
    movement.azimuthSpeed = 0
    movement.polarSpeed = 0
  }

  function sampleOrbit() {
    const orbit = controls.current
    const movement = rotation.current
    const gesture = movement.gesture
    if (!orbit || !gesture) return
    const azimuth = orbit.getAzimuthalAngle()
    const polar = orbit.getPolarAngle()
    const turn = azimuth - gesture.azimuth
    const azimuthDelta = Math.atan2(Math.sin(turn), Math.cos(turn))
    const polarDelta = polar - gesture.polar
    if (Math.abs(azimuthDelta) + Math.abs(polarDelta) < 0.0001) return

    const now = performance.now()
    const dt = Math.max(0.008, Math.min(0.1, (now - gesture.time) / 1000))
    const weight = gesture.lastMotion === null ? 1 : 1 - Math.exp(-dt / 0.025)
    const azimuthSample = Math.max(-1.8, Math.min(1.8, azimuthDelta / dt))
    const polarSample = Math.max(-1.4, Math.min(1.4, polarDelta / dt))
    movement.azimuthSpeed += (azimuthSample - movement.azimuthSpeed) * weight
    movement.polarSpeed += (polarSample - movement.polarSpeed) * weight
    if (Math.abs(azimuthDelta) >= 0.001) movement.direction = Math.sign(azimuthDelta)
    Object.assign(gesture, { azimuth, polar, time: now, lastMotion: now })
  }

  function endOrbit() {
    const movement = rotation.current
    const gesture = movement.gesture
    movement.gesture = null
    if (gesture?.lastMotion != null) {
      const elapsed = Math.max(0, performance.now() - gesture.lastMotion - 45)
      const decay = Math.exp(-elapsed / 85)
      movement.azimuthSpeed *= decay
      movement.polarSpeed *= decay
      movement.resumeAt = 0
    } else {
      pauseAfterZoom(movement)
    }
    invalidate()
  }

  useFrame((_, delta) => {
    const orbit = controls.current
    const movement = rotation.current
    if (!result && allowMotion && orbit && !movement.gesture) {
      if (performance.now() >= movement.resumeAt) {
        const dt = Math.min(delta, 0.05)
        const ease = 1 - Math.exp(-dt / momentumEase)
        const previousAzimuthSpeed = movement.azimuthSpeed
        const previousPolarSpeed = movement.polarSpeed
        movement.azimuthSpeed += (movement.direction * idleRotationSpeed - movement.azimuthSpeed) * ease
        movement.polarSpeed *= 1 - ease

        spherical.setFromVector3(camera.position.sub(orbit.target))
        spherical.theta += (previousAzimuthSpeed + movement.azimuthSpeed) * dt / 2
        const nextPolar = spherical.phi + (previousPolarSpeed + movement.polarSpeed) * dt / 2
        spherical.phi = Math.max(0.001, Math.min(Math.PI - 0.001, nextPolar))
        if (spherical.phi !== nextPolar) movement.polarSpeed = 0
        camera.position.setFromSpherical(spherical).add(orbit.target)
        orbit.update()
      }
      invalidate()
    }

    const buttons = markerLayer.current?.children
    if (!buttons) return
    camera.updateMatrixWorld()
    for (const [index, marker] of markers.entries()) {
      const button = buttons[index]
      if (!button) continue
      const normal = vector(marker, 1)
      const visible = normal.dot(camera.position) > radius + 0.03
      button.style.visibility = visible ? 'visible' : 'hidden'
      if (visible) {
        projected.copy(normal).multiplyScalar(radius + 0.026).project(camera)
        button.style.left = ((projected.x + 1) * 50) + '%'
        button.style.top = ((1 - projected.y) * 50) + '%'
      }
    }
  })

  return (
    <>
      <ambientLight intensity={1.6} />
      <directionalLight position={[-4, 6, 8]} intensity={1.9} color="#a7eded" />
      <mesh>
        <sphereGeometry args={[radius, 96, 64]} />
        <MeshTransmissionMaterial
          color="#3e7380"
          transmission={0.82}
          roughness={0.27}
          thickness={0.85}
          ior={1.15}
          chromaticAberration={0.015}
          samples={4}
          resolution={512}
          transparent
          opacity={0.81}
        />
      </mesh>
      <mesh>
        <sphereGeometry args={[radius + 0.01, 64, 48]} />
        <shaderMaterial
          transparent
          depthWrite={false}
          vertexShader={`
            varying vec3 surfaceNormal;
            varying vec3 eye;
            void main() {
              vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
              surfaceNormal = normalize(normalMatrix * normal);
              eye = normalize(-positionInView.xyz);
              gl_Position = projectionMatrix * positionInView;
            }
          `}
          fragmentShader={`
            varying vec3 surfaceNormal;
            varying vec3 eye;
            void main() {
              float rim = pow(1.0 - max(dot(normalize(surfaceNormal), normalize(eye)), 0.0), 5.0);
              gl_FragColor = vec4(0.18, 0.47, 0.54, rim * 0.65);
            }
          `}
        />
      </mesh>
      <lineSegments>
        <Geometry position={grid} />
        <lineBasicMaterial color="#43808a" transparent opacity={0.29} />
      </lineSegments>
      <lineSegments>
        <Geometry position={borders} />
        <lineBasicMaterial color="#4f8890" transparent opacity={0.52} />
      </lineSegments>
      <mesh>
        <sphereGeometry args={[radius + 0.008, 96, 64]} />
        <meshBasicMaterial map={honeycomb} alphaMap={landMask} transparent depthWrite={false} />
      </mesh>
      {segments.map(({ points, arrowhead, number, estimated }) => (
        <group key={number}>
          <Line
            points={points}
            color="#244bac"
            lineWidth={6}
            transparent
            opacity={0.33}
            depthWrite={false}
            renderOrder={10}
            dashed={estimated}
            dashSize={0.05}
            gapSize={0.026}
          />
          <Line
            points={points}
            color={estimated ? '#7095eb' : '#567ed9'}
            lineWidth={2.3}
            transparent
            depthWrite={false}
            renderOrder={11}
            dashed={estimated}
            dashSize={0.05}
            gapSize={0.026}
          />
          {points[0].distanceTo(points.at(-1)) > 0.11 && (
            <Line points={arrowhead} color="#a8c0f6" lineWidth={1.9} transparent depthWrite={false} renderOrder={12} />
          )}
        </group>
      ))}
      <RoutePulse segments={segments} allowMotion={allowMotion} following={following} stopFollowing={stopFollowing} controls={controls} />
      <OrbitControls
        ref={controls}
        enablePan={false}
        enableZoom={size.width > 740}
        minDistance={3.2}
        maxDistance={10.5}
        enableDamping={Boolean(result)}
        rotateSpeed={0.55}
        onStart={startOrbit}
        onChange={sampleOrbit}
        onEnd={endOrbit}
      />
    </>
  )
}

class GlobeBoundary extends Component {
  state = { unavailable: false }
  static getDerivedStateFromError() {
    return { unavailable: true }
  }
  render() {
    return this.state.unavailable
      ? <div className="globe-error">The globe needs WebGL. Hop details are still available.</div>
      : this.props.children
  }
}

export default function Globe({ result, selected, onSelect }) {
  const controls = useRef(null)
  const markerLayer = useRef(null)
  const [help, setHelp] = useState(false)
  const [allowMotion, setAllowMotion] = useState(false)
  const [followedRoute, setFollowedRoute] = useState(null)
  const stopFollowing = useCallback(() => setFollowedRoute(null), [])
  const rotation = useRef({ direction: 1, azimuthSpeed: 0, polarSpeed: 0, resumeAt: 0, gesture: null })
  const mapped = result?.hops.filter((hop) => hop.location).length ?? 0
  const originLabel = result?.sourceLabel ?? (result?.example ? 'Example origin' : 'Your IP')
  const markers = useMemo(() => {
    if (!result) return []
    const route = result.hops.filter((hop) => hop.location).map((hop) => ({
      ...hop.location, number: hop.number, destination: hop.ip === result.destination, label: hop.ip,
    }))
    return result.source ? [{
      ...result.source, number: 0, source: true, label: result.sourceLabel ?? 'Origin',
    }, ...route] : route
  }, [result])

  const segments = useMemo(() => markers.slice(1).flatMap((marker, index) => {
    const previous = markers[index]
    const points = surfacePath(previous, marker)
    return points ? [{
      points,
      angle: points[0].angleTo(points.at(-1)),
      arrowhead: pathArrow(points),
      number: marker.number,
      estimated: marker.number - previous.number > 1,
    }] : []
  }), [markers])
  const canFollow = allowMotion && segments.reduce((total, segment) => total + segment.angle, 0) >= followMinAngle
  const following = canFollow && followedRoute === result

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      setAllowMotion(!preference.matches)
      if (preference.matches) stopFollowing()
    }
    update()
    preference.addEventListener('change', update)
    return () => preference.removeEventListener('change', update)
  }, [stopFollowing])

  function zoom(factor) {
    const orbit = controls.current
    if (!orbit) return
    stopFollowing()
    pauseAfterZoom(rotation.current)
    const offset = orbit.object.position.clone().sub(orbit.target)
    const distance = Math.min(orbit.maxDistance, Math.max(orbit.minDistance, offset.length() * factor))
    orbit.object.position.copy(orbit.target).add(offset.setLength(distance))
    orbit.update()
  }

  function reset() {
    const orbit = controls.current
    if (!orbit) return
    stopFollowing()
    pauseAfterZoom(rotation.current)
    orbit.object.position.copy(viewPosition(result, markers))
    orbit.update()
  }

  return (
    <section className={result ? 'globe-panel' : 'globe-panel idle'} aria-label="Interactive route globe">
      <div className="map-canvas">
        <GlobeBoundary>
          <Canvas
            camera={{ fov: 36, position: vector(defaultView, cameraDistance).toArray() }}
            dpr={[1, 1.5]}
            frameloop="demand"
            fallback={<div className="globe-error">The globe needs WebGL. Hop details are still available.</div>}
          >
            <Earth
              result={result}
              selected={selected}
              markers={markers}
              markerLayer={markerLayer}
              controls={controls}
              rotation={rotation}
              segments={segments}
              allowMotion={allowMotion}
              following={following}
              stopFollowing={stopFollowing}
            />
          </Canvas>
        </GlobeBoundary>
      </div>
      <div className="map-markers" ref={markerLayer}>
        {markers.map((marker) => (
          <button
            key={marker.number}
            type="button"
            className={`map-pin ${marker.source ? 'source' : ''} ${marker.destination ? 'destination' : ''} ${selected === marker.number ? 'active' : ''}`}
            aria-label={`${marker.source ? 'Origin' : 'Hop ' + marker.number}, ${marker.city || marker.label}`}
            aria-pressed={selected === marker.number}
            onClick={() => {
              stopFollowing()
              onSelect(marker.number)
            }}
          >
            <span className="pin-tooltip">{marker.source && result.sourceLabel ? marker.label : marker.city || marker.label}</span>
          </button>
        ))}
      </div>
      {result && <div className="map-heading">IPv4 · {mapped} mapped {mapped === 1 ? 'hop' : 'hops'}</div>}
      <div className="map-tools">
        <div className="zoom-tools">
          <button type="button" onClick={() => zoom(0.8)} title="Zoom in" aria-label="Zoom in"><Plus size={17} /></button>
          <button type="button" onClick={() => zoom(1.25)} title="Zoom out" aria-label="Zoom out"><Minus size={17} /></button>
        </div>
        <button type="button" onClick={reset} title="Reset globe view" aria-label="Reset globe view"><Crosshair size={16} /></button>
        {canFollow && (
          <button
            className="follow-packet"
            type="button"
            aria-label="Follow packet"
            title={following ? 'Stop following' : 'Follow packet'}
            aria-pressed={following}
            onClick={() => setFollowedRoute(following ? null : result)}
          >
            {following ? <Square size={13} aria-hidden="true" /> : <ScanLine size={16} aria-hidden="true" />}
            <span aria-hidden="true">{following ? 'Stop following' : 'Follow packet'}</span>
          </button>
        )}
      </div>
      {result && <div className="map-legend" aria-label={`Outbound direction from ${originLabel} through the hops to the destination IP`}>
        <span><i className="legend-origin" /> {originLabel}</span>
        <span className="legend-arrow" aria-hidden="true">→</span>
        <span><i className="legend-hop" /> Hops</span>
        <span className="legend-arrow" aria-hidden="true">→</span>
        <span><i className="legend-destination" /> Destination</span>
      </div>}
      <button className="map-help" type="button" onClick={() => setHelp(!help)} aria-expanded={help} aria-label="Globe controls help"><CircleHelp size={17} /></button>
      {help && <p className="map-tip">Drag to rotate and use + or − to zoom. {result
        ? 'Arrows show the outbound path. Dashed links estimate the path between mapped hops.'
        : 'The globe rotates slowly when no route is displayed.'}</p>}
    </section>
  )
}
