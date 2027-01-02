const VERTEX = `attribute vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }`

const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float time, turn, glow, dust, dusk;
uniform vec3 low, high, curtain, crown;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

float cloud(vec2 p) {
  float sum = 0.0, part = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += part * noise(p);
    p = p * 2.03 + 17.1;
    part *= 0.5;
  }
  return sum;
}

float starLayer(vec2 p, float cell, float rare) {
  vec2 id = floor(p * cell), at = fract(p * cell) - 0.5;
  float seed = hash(id);
  if (seed < rare) return 0.0;
  vec2 shift = vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5;
  float far = length(at - shift * 0.7);
  float shine = (seed - rare) / (1.0 - rare);
  float blink = 0.8 + 0.2 * sin(time * (1.0 + 3.0 * shine) + seed * 90.0);
  return blink * (0.35 + shine) * smoothstep(0.075, 0.0, far);
}

float ridge(float x, float height, float rough, float seed) {
  return height + rough * (cloud(vec2(x * 1.6 + seed, seed)) - 0.5);
}

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec2 p = vec2((gl_FragCoord.x - 0.5 * size.x) / size.y + turn, uv.y);
  vec3 color = mix(low, high, smoothstep(0.08, 0.95, uv.y));
  color += dusk * vec3(1.0, 0.42, 0.2) * exp(-6.5 * max(uv.y - 0.14, 0.0));

  float band = p.y - 0.62 - 0.34 * (p.x - turn * 0.25);
  float milk = exp(-band * band * 16.0) * cloud(p * 3.2 + 4.0);
  float lane = smoothstep(0.35, 0.75, cloud(p * 5.0 + 11.0));
  color += dust * milk * mix(vec3(0.62, 0.68, 1.0), vec3(1.0, 0.72, 0.62), lane) * (1.15 - 0.85 * lane);

  float dark = 1.0 - 0.7 * dusk * (1.0 - uv.y);
  color += dark * (starLayer(p, 26.0, 0.9) + 0.8 * starLayer(p + 5.0, 48.0, 0.88)
    + (0.45 + dust * milk) * starLayer(p + 9.0, 95.0, 0.84)) * vec3(0.92, 0.96, 1.0);

  vec3 lights = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    float n = float(i);
    float sway = 0.17 * sin(p.x * (1.7 + n * 0.6) + time * 0.16 + n * 2.1)
      + 0.12 * (cloud(vec2(p.x * 1.8 + n * 9.0, time * 0.07)) - 0.5);
    float foot = 0.36 + 0.11 * n + sway;
    float rise = p.y - foot;
    float ray = 0.45 + 0.75 * noise(vec2(p.x * 26.0 + n * 40.0 + sway * 30.0, time * 0.35));
    float body = smoothstep(-0.015, 0.035, rise) * exp(-rise * (4.6 + n)) * ray;
    float where = smoothstep(0.25, 0.7, cloud(vec2(p.x * 0.9 + n * 5.0, 3.0 + time * 0.03)));
    lights += body * where * mix(curtain, crown, smoothstep(0.03, 0.34, rise));
  }
  color += glow * lights * 1.7;

  float far = ridge(p.x, 0.19, 0.16, 3.0);
  float near = ridge(p.x * 1.3, 0.1, 0.12, 21.0);
  vec3 haze = mix(low, curtain * glow, 0.22) * 0.55 + dusk * vec3(0.2, 0.06, 0.05);
  color = mix(color, haze, smoothstep(0.002, -0.002, uv.y - far));
  color = mix(color, low * 0.16, smoothstep(0.002, -0.002, uv.y - near));
  color += (hash(gl_FragCoord.xy + fract(time)) - 0.5) / 255.0;
  gl_FragColor = vec4(color, 1.0);
}
`

const LOOKS = {
  aurora: {
    low: [0.02, 0.1, 0.17],
    high: [0.01, 0.02, 0.09],
    curtain: [0.12, 0.95, 0.6],
    crown: [0.6, 0.22, 0.95],
    glow: 0.55,
    dust: 0.15,
    dusk: 0,
  },
  galaxy: {
    low: [0.07, 0.07, 0.17],
    high: [0.01, 0.015, 0.05],
    curtain: [0.3, 0.4, 0.9],
    crown: [0.7, 0.4, 0.9],
    glow: 0,
    dust: 1.25,
    dusk: 0.12,
  },
  dusk: {
    low: [0.3, 0.12, 0.26],
    high: [0.03, 0.05, 0.2],
    curtain: [0.9, 0.4, 0.5],
    crown: [0.6, 0.3, 0.9],
    glow: 0,
    dust: 0.12,
    dusk: 0.75,
  },
}

function compile(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader))
  return shader
}

export const DUSK = LOOKS.dusk.high

const STOPS = [
  { at: 0, look: LOOKS.dusk },
  { at: 0.45, look: LOOKS.galaxy },
  { at: 0.82, look: LOOKS.aurora },
]
const MOST_PIXELS = 1_100_000
const CALM_FRAME_MS = 25
const SCROLL_FRAME_MS = 12
const TURN = 0.55

const between = (from, to, part) =>
  Array.isArray(from)
    ? from.map((value, index) => between(value, to[index], part))
    : from + (to - from) * part

function lookAt(progress) {
  const next = STOPS.findIndex(({ at }) => at > progress)
  if (next === -1) return STOPS.at(-1).look
  const [from, to] = [STOPS[next - 1], STOPS[next]]
  const part = (progress - from.at) / (to.at - from.at)
  const eased = part * part * (3 - 2 * part)
  return Object.fromEntries(
    Object.entries(from.look).map(([name, value]) => [
      name,
      between(value, to.look[name], eased),
    ])
  )
}

function createPainter(canvas) {
  const gl = canvas.getContext("webgl", { antialias: false })
  if (!gl) return
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  const triangle = new Float32Array([-1, -1, 3, -1, -1, 3])
  gl.bufferData(gl.ARRAY_BUFFER, triangle, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.bindAttribLocation(program, 0, "at")
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const places = new Map()
  const place = (name) => {
    if (!places.has(name))
      places.set(name, gl.getUniformLocation(program, name))
    return places.get(name)
  }

  return function paint(values) {
    const { clientWidth, clientHeight } = canvas
    const scale = Math.min(
      devicePixelRatio,
      Math.sqrt(MOST_PIXELS / (clientWidth * clientHeight))
    )
    const width = Math.round(clientWidth * scale)
    const height = Math.round(clientHeight * scale)
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    gl.viewport(0, 0, width, height)
    gl.uniform2f(place("size"), width, height)
    for (const [name, value] of Object.entries(values))
      if (Array.isArray(value)) gl.uniform3fv(place(name), value)
      else gl.uniform1f(place(name), value)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

export function startSky({ canvas, section, still }) {
  const paint = createPainter(canvas)
  if (!paint) return
  let frame = 0
  let last = 0
  let lastTop = 0

  function draw(now, { top, height }) {
    const way = height - innerHeight
    const progress = Math.min(1, Math.max(0, -top / way))
    paint({
      ...lookAt(progress),
      time: still ? 40 : 40 + now / 1000,
      turn: progress * TURN,
    })
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    const area = section.getBoundingClientRect()
    const wait = area.top === lastTop ? CALM_FRAME_MS : SCROLL_FRAME_MS
    if (now - last < wait) return
    last = now
    lastTop = area.top
    draw(now, area)
  }

  new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame)
    if (entry.isIntersecting) frame = requestAnimationFrame(tick)
  }).observe(section)
}
