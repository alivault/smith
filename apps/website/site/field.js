const TRAIL_LENGTH = 14
const RING_COUNT = 4
const RING_SECONDS = 1.6
const TRAIL_STEP_PX = 22
const QUIET_AFTER_MS = 3000
const QUIET_FRAME_MS = 25

const VERTEX_SHADER = `
attribute vec2 corner;
void main() {
  gl_Position = vec4(corner, 0.0, 1.0);
}`

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 size;
uniform float time;
uniform float middle;
uniform float spread;
uniform float light;
uniform vec3 end;
uniform vec3 trail[${TRAIL_LENGTH}];
uniform vec3 rings[${RING_COUNT}];

const float COLUMN = 7.0;
const float ROW = 5.0;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(float x, float seed) {
  float cell = floor(x);
  float part = fract(x);
  part = part * part * (3.0 - 2.0 * part);
  return mix(hash(vec2(cell, seed)), hash(vec2(cell + 1.0, seed)), part);
}

float band(float distance, float width) {
  float ratio = distance / width;
  return exp(-ratio * ratio);
}

float forkOpen(float x, float start, float narrow) {
  float away = smoothstep(start - narrow, start + 0.3 - narrow, x);
  float back = smoothstep(0.7 - start + narrow, 1.0 - start + narrow, x);
  return away * (1.0 - back);
}

float forkBand(float y, float from, float depth, float open) {
  float steep = 4.0 * open * (1.0 - open);
  float shown = smoothstep(0.0, 0.16, open);
  return band(y - from - open * depth, 46.0 + 60.0 * steep) * shown * mix(0.92, 0.74, open);
}

void main() {
  vec2 pixel = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 uv = pixel / size;

  float column = floor(pixel.x / COLUMN);
  float speed = hash(vec2(column, 7.0));
  float dash = 10.0 + floor(speed * 3.0) * 5.0;
  float drift = speed * 40.0 + time * (3.0 + speed * 9.0);
  vec2 cell = vec2(column, floor((pixel.y + drift) / dash));
  vec2 center = vec2((column + 0.5) * COLUMN, (floor(pixel.y / ROW) + 0.5) * ROW);

  float touch = 0.0;
  vec2 bent = center;
  for (int i = 0; i < ${TRAIL_LENGTH}; i++) {
    vec2 away = center - trail[i].xy;
    float force = exp(-dot(away, away) / 14000.0) * trail[i].z;
    touch += force;
    bent -= normalize(away + 0.01) * force * 46.0;
  }

  float ring = 0.0;
  for (int i = 0; i < ${RING_COUNT}; i++) {
    float age = rings[i].z;
    float edge = length(center - rings[i].xy) - age * 520.0;
    float strength = max(0.0, 1.0 - age / ${RING_SECONDS.toFixed(1)});
    ring += exp(-edge * edge / 2600.0) * strength * step(0.001, age);
  }

  float x = bent.x / size.x;
  float narrow = smoothstep(900.0, 420.0, size.x) * 0.34;
  float split = smoothstep(0.02 - narrow, 0.34 - narrow, x);
  float merge = smoothstep(0.66 + narrow, 0.98 + narrow, x);
  float open = split * (1.0 - merge);

  float sway = (noise(x * 3.0 + time * 0.12, 1.0) - 0.5) * 46.0;
  float slope = (0.5 - x) * min(150.0, size.x * 0.1);
  float base = middle + slope + sway * 0.5;
  float width = mix(64.0, 44.0, open);
  float upper = band(bent.y - (base - open * spread + sway * 0.4), width);
  float lowerPath = base + open * spread * 0.94 - sway * 0.4;
  float lower = band(bent.y - lowerPath, width);
  float trunk = band(bent.y - base, 64.0) * (1.0 - smoothstep(0.0, 0.42, open));
  float room = size.y - middle - spread;
  vec3 forks = vec3(
    forkBand(bent.y, lowerPath, room * 0.2 + sway, forkOpen(x, 0.03, narrow)),
    forkBand(bent.y, lowerPath, room * 0.42 - sway, forkOpen(x, 0.0, narrow)),
    forkBand(bent.y, lowerPath, room * 0.64 + sway, forkOpen(x, -0.04, narrow))
  );
  float fork = max(max(forks.x, forks.y), forks.z);
  float branch = max(max(max(upper, lower), trunk), fork);

  float grain = hash(cell);
  float pulse = smoothstep(0.86, 1.0, fract(x * 1.4 - time * 0.07));
  float lit = branch * (1.0 + pulse * 0.5);
  lit += (grain - 0.5) * 0.42 * smoothstep(0.02, 0.4, branch);
  lit += min(touch, 1.0) * 0.26 + ring * 0.5;

  float offset = abs(bent.y - base) / spread;
  float speck = smoothstep(0.93, 1.0, hash(cell + vec2(0.0, 90.0))) * 0.42;
  speck *= smoothstep(1.9, 0.57, offset);
  speck *= mix(1.0, smoothstep(0.45, 0.8, offset), open);
  lit = clamp(max(lit, speck), 0.0, 1.0);

  float level = floor(lit * 5.0 + 0.35) / 5.0;
  float halfBar = level > 0.7 ? 2.6 : level > 0.35 ? 1.6 : 0.6;
  float fromMiddle = abs(fract(pixel.x / COLUMN) - 0.5) * COLUMN;
  float bar = step(fromMiddle, halfBar) * step(0.12, level);

  vec3 deep = vec3(0.012, 0.055, 0.2);
  vec3 blue = vec3(0.03, 0.33, 0.93);
  vec3 sky = vec3(0.2, 0.63, 1.0);
  float topRight = 1.0 - smoothstep(0.0, 1.05, length((uv - vec2(0.86, 0.02)) * vec2(1.0, 1.15)));
  float left = 1.0 - smoothstep(0.0, 0.85, length((uv - vec2(0.1, 0.5)) * vec2(1.0, 1.2)));
  vec3 ground = mix(deep, blue, clamp(topRight * 0.95 + left * 0.62 + light * 0.34, 0.0, 1.0));
  ground = mix(ground, sky, pow(topRight, 3.0) * 0.55);

  vec3 white = vec3(0.68, 0.88, 1.0);
  vec3 pink = vec3(1.0, 0.42, 0.68);
  vec3 green = vec3(0.3, 0.95, 0.66);
  vec3 ink = mix(white, upper > lower ? pink : green, smoothstep(0.12, 0.5, open) * 0.8);
  vec3 amber = vec3(1.0, 0.8, 0.5);
  vec3 violet = vec3(0.74, 0.58, 1.0);
  vec3 cyan = vec3(0.32, 0.82, 1.0);
  vec3 forkInk = (amber * forks.x + violet * forks.y + cyan * forks.z) /
    max(forks.x + forks.y + forks.z, 0.001);
  ink = mix(ink, forkInk, smoothstep(-0.15, 0.15, fork - max(max(upper, lower), trunk)));
  ink = mix(ink, vec3(1.0), smoothstep(0.82, 0.99, grain) * 0.6 + pulse * 0.3 * branch);

  ground = mix(ground, end, smoothstep(0.56, 0.94, uv.y));
  float ended = 1.0 - smoothstep(0.74, 0.97, uv.y);
  vec3 color = mix(ground, ink, bar * ended * (0.2 + 0.62 * level));
  color += ink * branch * ended * 0.07;
  float dither = (hash(pixel + time) - 0.5) / 200.0;
  gl_FragColor = vec4(color + dither, 1.0);
}`

const UNIFORMS = [
  "size",
  "time",
  "middle",
  "spread",
  "light",
  "end",
  "trail",
  "rings",
]

function createProgram(gl) {
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null
}

export function startField({ canvas, hero, text, end }) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    powerPreference: "low-power",
  })
  const program = gl && createProgram(gl)
  if (!program) {
    canvas.hidden = true
    return
  }

  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW
  )
  const corner = gl.getAttribLocation(program, "corner")
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  const uniform = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)])
  )

  const still = matchMedia("(prefers-reduced-motion: reduce)")
  const light = matchMedia("(prefers-color-scheme: light)")
  const trail = new Float32Array(TRAIL_LENGTH * 3)
  const rings = new Float32Array(RING_COUNT * 3)
  let trailIndex = 0
  let ringIndex = 0
  let lastPoint = null
  let touchedAt = -Infinity
  let visible = true
  let frame = 0
  let drawnAt = 0
  let time = 40

  function draw() {
    gl.uniform1f(uniform.time, time)
    gl.uniform3fv(uniform.trail, trail)
    gl.uniform3fv(uniform.rings, rings)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function measure() {
    const area = canvas.getBoundingClientRect()
    const words = text.getBoundingClientRect()
    canvas.width = Math.round(area.width)
    canvas.height = Math.round(area.height)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(uniform.size, canvas.width, canvas.height)
    gl.uniform1f(uniform.middle, words.top - area.top + words.height / 2)
    gl.uniform1f(uniform.spread, words.height / 2 + 44)
    gl.uniform1f(uniform.light, light.matches ? 1 : 0)
    gl.uniform3fv(uniform.end, end)
    draw()
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    const quiet = now - touchedAt > QUIET_AFTER_MS
    if (quiet && now - drawnAt < QUIET_FRAME_MS) return
    const seconds = Math.min((now - drawnAt) / 1000, 0.05)
    drawnAt = now
    time += seconds
    for (let i = 2; i < trail.length; i += 3) {
      trail[i] *= Math.exp(-seconds * 1.9)
    }
    for (let i = 2; i < rings.length; i += 3) {
      if (rings[i] > 0) rings[i] += seconds
      if (rings[i] > RING_SECONDS) rings[i] = 0
    }
    draw()
  }

  function run() {
    cancelAnimationFrame(frame)
    if (visible && !still.matches && !document.hidden) {
      frame = requestAnimationFrame(tick)
    }
  }

  function pointIn(event) {
    const area = canvas.getBoundingClientRect()
    return [event.clientX - area.left, event.clientY - area.top]
  }

  hero.addEventListener("pointermove", (event) => {
    const point = pointIn(event)
    if (
      lastPoint &&
      Math.hypot(point[0] - lastPoint[0], point[1] - lastPoint[1]) <
        TRAIL_STEP_PX
    )
      return
    lastPoint = point
    touchedAt = performance.now()
    trail.set([...point, 0.75], trailIndex * 3)
    trailIndex = (trailIndex + 1) % TRAIL_LENGTH
  })
  hero.addEventListener("pointerdown", (event) => {
    touchedAt = performance.now()
    rings.set([...pointIn(event), 0.01], ringIndex * 3)
    ringIndex = (ringIndex + 1) % RING_COUNT
  })
  canvas.addEventListener("webglcontextlost", () => {
    cancelAnimationFrame(frame)
    canvas.hidden = true
  })
  document.addEventListener("visibilitychange", run)
  still.addEventListener("change", run)
  light.addEventListener("change", measure)
  new ResizeObserver(measure).observe(canvas)
  new ResizeObserver(measure).observe(text)
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    run()
  }).observe(canvas)
}
