// First step of the KTH simulation (a4df79d, unsorted XcT_gen2000.in).
// Each record contains two centered positions and unit axes, in time order.
// The 12 components are signed little-endian 16-bit integers scaled by 2048.
const count = 2000;
const stride = 24;
const figure = document.querySelector('.fibers');
const poster = figure.querySelector('img');
const button = figure.querySelector('button');
const canvas = figure.querySelector('canvas');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const dark = matchMedia('(prefers-color-scheme: dark)');

const vertex = `#version 300 es
layout(location=0) in vec2 corner;
layout(location=1) in vec3 startPosition;
layout(location=2) in vec3 startAxis;
layout(location=3) in vec3 endPosition;
layout(location=4) in vec3 endAxis;
uniform mat3 camera;
uniform float stepMix;
uniform vec3 palette[14];
out vec3 color;

void main() {
  vec3 center = mix(startPosition, endPosition, stepMix) / 2048.0;
  vec3 axis = normalize(mix(startAxis, endAxis, stepMix));
  vec3 point = camera * (center + corner.x * axis);
  vec2 direction = (camera * axis).xy;
  vec2 normal = vec2(-direction.y, direction.x) / max(length(direction), 0.0001);

  // Match the poster's projection and line width in a 290-unit frame with 5% bleed.
  vec2 xy = 15.59 * point.xy + vec2(0.59, -2.98) + 1.75 * corner.y * normal;
  gl_Position = vec4(xy / 159.5, point.z / 11.0, 1.0);
  // The second color loop in fibers_state.m starts at MATLAB index 1000.
  color = palette[gl_InstanceID % 7 + (gl_InstanceID >= 999 ? 7 : 0)];
}`;

const fragment = `#version 300 es
precision mediump float;
in vec3 color;
out vec4 pixel;
void main() {
  pixel = vec4(color, 1.0);
}`;

function renderer(gl, data) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);

  // One strip per fiber. Interpolated depth resolves crossings as the camera moves.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Int8Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.BYTE, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  for (let i = 1; i <= 4; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 3, gl.SHORT, false, stride, (i - 1) * 6);
    gl.vertexAttribDivisor(i, 1);
  }

  const camera = gl.getUniformLocation(program, 'camera');
  const step = gl.getUniformLocation(program, 'stepMix');
  const palette = gl.getUniformLocation(program, 'palette[0]');
  function setColors() {
    const colors = dark.matches
      ? '301d19 5e2c1f 8b3c23 b14921 df5f28 ff8045 ffa46d 153234 254d51 336568 478f94 6bbabe 85ced1 b2e2e4'
      : 'fee5d9 fcbba1 fc9272 fb6a4a ef3b2c cb181d 99000d d3f0f0 ade1e3 85ced1 72c3c6 4daaae 2c888f 075964';
    gl.uniform3fv(palette, colors.match(/[a-f0-9]{2}/g).map(hex => parseInt(hex, 16) / 255));
  }

  function draw(time) {
    // One slow orbit and six eased trips between the two states, starting at the poster.
    const phase = 2 * Math.PI * (time % 96000) / 96000;
    const azimuth = phase - 37.5 * Math.PI / 180;
    const c = Math.cos(azimuth), s = Math.sin(azimuth);
    const tilt = Math.cos(Math.PI / 6);
    gl.uniformMatrix3fv(camera, false, [
      c, -s * 0.5, -s * tilt,
      s,  c * 0.5,  c * tilt,
      0,  tilt,    -0.5,
    ]);
    gl.uniform1f(step, 0.5 + 0.5 * Math.cos(6 * phase));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }
  return { setColors, draw };
}

async function start() {
  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' });
  if (!gl) return;
  const response = await fetch('/img/rigid-fibers.bin');
  if (!response.ok) return;
  const data = await response.arrayBuffer();
  if (data.byteLength !== count * stride) return;
  const { setColors, draw } = renderer(gl, data);
  let visible = false;
  let paused = false;
  let elapsed = 0;
  let last = 0;
  let frame;

  function tick(now) {
    const delta = now - last;
    if (delta >= 1000 / 30 - 1) {
      elapsed += Math.min(delta, 100);
      last = now;
      draw(elapsed);
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    button.hidden = reduced.matches || gl.isContextLost();
    poster.hidden = !button.hidden;
    if (button.hidden || !visible || document.hidden) return;
    // Sample at screen resolution, with 2x supersampling on standard displays.
    const size = Math.round(canvas.getBoundingClientRect().width * Math.max(2, devicePixelRatio));
    if (canvas.width !== size) {
      canvas.width = canvas.height = size;
      gl.viewport(0, 0, size, size);
    }
    setColors();
    draw(elapsed);
    if (!paused) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  button.addEventListener('click', () => {
    paused = !paused;
    button.title = paused ? 'Play fiber animation' : 'Pause fiber animation';
    button.setAttribute('aria-label', button.title);
    sync();
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(figure);
  canvas.addEventListener('webglcontextlost', sync);
  window.addEventListener('resize', sync);
  document.addEventListener('visibilitychange', sync);
  dark.addEventListener('change', sync);
  reduced.addEventListener('change', sync);
}

function enable() {
  if (reduced.matches) return;
  reduced.removeEventListener('change', enable);
  start().catch(error => console.warn('Using the still fiber plot.', error));
}
reduced.addEventListener('change', enable);
enable();
