/** Draws the glass plates, the beams and the wall of quotes. It holds no pricing logic. */
function createScene(canvas, still) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (!gl) return null;
  const PER_TILE = 9999, TILE = 3, GAP = 0.55, FIELD_X = 9, FIELD_Z = -15, FOV = 0.62;

  const program = (vertex, fragment) => {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, "#version 300 es\nprecision highp float;\n" + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return new Proxy({}, { get: (_, name) => name === "id" ? p : gl.getUniformLocation(p, name) });
  };
  const glass = program(`
    layout(location=0) in vec3 at; layout(location=1) in vec2 uv; uniform mat4 view; out vec2 st;
    void main() { st = uv; gl_Position = view * vec4(at, 1.); }`, `
    in vec2 st; uniform sampler2D art; uniform float light; out vec4 color;
    void main() { vec4 c = texture(art, st); color = vec4(c.rgb * light, c.a * min(1., light + .15)); }`);
  const beam = program(`
    layout(location=0) in vec4 at; layout(location=1) in vec2 edge; layout(location=2) in vec4 tint; out vec2 e; out vec4 c;
    void main() { e = edge; c = tint; gl_Position = at; }`, `
    in vec2 e; in vec4 c; uniform float now; out vec4 color;
    void main() {
      float d = abs(e.x), core = smoothstep(.22, .08, d), glow = pow(1. - d, 3.) * .34;
      float pulse = 1. + .8 * exp(-60. * pow(fract(e.y - now * .45) - .5, 2.));
      color = vec4(c.rgb * c.a * (core + glow) * pulse, 0.);
    }`);
  // Each point works out its own place from its number: a tile for each product and term, one row for every hundred seats.
  const dots = program(`
    layout(location=0) in float state; uniform mat4 view; uniform float terms, now, scale, dim; uniform vec2 corner; uniform float shown[40]; out vec4 c;
    void main() {
      int tile = gl_VertexID / ${PER_TILE}, seats = gl_VertexID - tile * ${PER_TILE} + 1;
      vec2 place = vec2(float(seats % 100), float(seats / 100)) / 100.;
      vec2 cell = vec2(floor(float(tile) / terms), mod(float(tile), terms));
      float ready = clamp((now - shown[tile]) * 1.6 - place.y * .6, 0., 1.);
      float wrong = step(1.5, state) * ready, right = step(.5, state) * (1. - step(1.5, state)) * ready;
      vec3 at = vec3(corner.x + cell.x * ${TILE + GAP} + place.x * ${TILE.toFixed(1)}, corner.y - cell.y * ${TILE + GAP} - place.y * ${TILE.toFixed(1)}, ${FIELD_Z.toFixed(1)} + wrong * .06);
      gl_Position = view * vec4(at, 1.);
      gl_PointSize = max(1., scale * (.014 + .012 * wrong) / gl_Position.w);
      vec3 tint = mix(vec3(.38, .62, .53), vec3(1., .27, .21), wrong);
      c = vec4(tint, (.3 + .3 * right + .7 * wrong) * dim);
    }`, `
    in vec4 c; out vec4 color; void main() { color = vec4(c.rgb * c.a, 0.); }`);

  const buffer = (locations, stride) => {
    const vao = gl.createVertexArray(), data = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, data);
    let offset = 0;
    locations.forEach((size, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, offset * 4); offset += size; });
    return { vao, data };
  };
  const glassBuffer = buffer([3, 2], 5), beamBuffer = buffer([4, 2, 4], 10);
  const fieldVao = gl.createVertexArray(), fieldData = gl.createBuffer();
  gl.bindVertexArray(fieldVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, fieldData);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 1, gl.UNSIGNED_BYTE, false, 1, 0);
  const sharp = gl.getExtension("EXT_texture_filter_anisotropic");

  const plate = (x, z, yaw, w, h, pixels) => {
    const art = document.createElement("canvas");
    art.width = pixels; art.height = Math.round(pixels * h / w);
    return { x, y: 0, z, yaw, w, h, art, ink: art.getContext("2d"), texture: gl.createTexture(), light: 0, goal: 0 };
  };
  const plates = [
    plate(0, 0, 0.16, 5.4, 3.5, 1620),
    ...[1, 2, 3, 4].map((i) => plate(1.6 + i * 4.3, -0.5 * i, 0.16, 3.6, 2.5, 1080)),
    // The film also uses two plates before the model and six after it.
    ...[-9.3, -5, 24.4, 28.7, 34.2, 38.5, 44, 48.3].map((x) => plate(x, x < 0 ? 0.3 : -2.4, 0.16, 3.6, 2.5, 1080)),
  ];
  let labels = null;
  const field = { products: 1, terms: 1, count: 0, corner: [0, 0], shown: new Float32Array(40).fill(1e9), states: new Uint8Array(0) };

  function upload(p) {
    gl.bindTexture(gl.TEXTURE_2D, p.texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.art);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    wake();
  }
  /** A place on a plate, given in the pixels of its drawing. */
  function on(p, px, py) {
    const u = (px / p.art.width - 0.5) * p.w, v = (0.5 - py / p.art.height) * p.h;
    return [p.x + u * Math.cos(p.yaw), p.y + v, p.z - u * Math.sin(p.yaw)];
  }
  function setField(products, terms) {
    const [w, h] = [products * (TILE + GAP) - GAP, terms * (TILE + GAP) - GAP];
    Object.assign(field, { products, terms, w, h, count: products * terms * PER_TILE, corner: [FIELD_X - w / 2, h / 2], states: new Uint8Array(products * terms * PER_TILE) });
    field.shown.fill(1e9);
    if (labels) gl.deleteTexture(labels.texture);
    labels = plate(FIELD_X - 0.9, FIELD_Z, 0, w + 3.4, h + 1.8, 2048);
    sendStates();
  }
  function sendStates() {
    gl.bindBuffer(gl.ARRAY_BUFFER, fieldData);
    gl.bufferData(gl.ARRAY_BUFFER, field.states, gl.DYNAMIC_DRAW);
    wake();
  }
  const spot = (tile, seats) => [
    field.corner[0] + Math.floor(tile / field.terms) * (TILE + GAP) + (seats % 100) / 100 * TILE,
    field.corner[1] - (tile % field.terms) * (TILE + GAP) - Math.floor(seats / 100) / 100 * TILE, FIELD_Z,
  ];

  // Camera. A pose names what must fit in view; the distance follows from the window's shape.
  const camera = { x: 0, y: 0, z: 0, d: 9, yaw: 0.2, pitch: 0.05, ox: 0, oy: 0 };
  let goal = { ...camera }, beams = [], beamStart = 0, beamClock = null, first = true, dim = 0.6, dimGoal = 0.6, pace = 2.7;
  const pointer = { x: 0, y: 0, gx: 0, gy: 0 };
  function look({ target, fit, yaw = 0, pitch = 0, room, wall = 0.6, speed = 2.7 }) {
    pace = speed;
    // room is the part of the window, in pixels, that no text or panel covers.
    const shape = canvas.clientWidth / canvas.clientHeight, half = Math.tan(FOV / 2);
    const wide = (room.right - room.left) / canvas.clientWidth, tall = Math.max(0.12, (room.bottom - room.top) / canvas.clientHeight);
    const d = Math.max(fit[1] / 2 / half / tall, fit[0] / 2 / half / shape / wide);
    const ox = 1 - (room.left + room.right) / canvas.clientWidth, oy = (room.top + room.bottom) / canvas.clientHeight - 1;
    goal = { x: target[0], y: target[1], z: target[2], d, yaw, pitch, ox, oy };
    dimGoal = wall;
    if (first || still) { Object.assign(camera, goal); dim = wall; first = false; }
    wake();
  }
  const multiply = (a, b) => {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  };
  function viewMatrix() {
    const yaw = camera.yaw + pointer.x * 0.07, pitch = camera.pitch - pointer.y * 0.04, f = 1 / Math.tan(FOV / 2);
    const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
    const back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = [-sy * sp, cp, -cy * sp];
    const eye = [camera.x + back[0] * camera.d, camera.y + back[1] * camera.d, camera.z + back[2] * camera.d];
    const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
    const [near, far] = [0.1, 400];
    return multiply(
      [f / (canvas.width / canvas.height), 0, 0, 0, 0, f, 0, 0, camera.ox, camera.oy, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0],
      [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, dot(right), dot(up), dot(back), 1]);
  }

  /** Each beam: path(t) gives a point, with a strength, a delay in seconds, a width and a colour. The film passes its own clock, so its beams can be paused and dragged. */
  function setBeams(list, clock = null) { beams = list; beamClock = clock; beamStart = performance.now() / 1000; wake(); }
  const SEGMENTS = 44, FLOATS = 10;
  function drawBeams(view, now) {
    const out = [];
    for (const b of beams) {
      const grown = still ? 1 : Math.min(1, Math.max(0, ((beamClock ? beamClock() : now - beamStart) - (b.delay ?? 0)) / 0.8));
      if (!grown) continue;
      const end = 1 - (1 - grown) ** 3, line = [];
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS * end, [x, y, z] = b.path(t);
        line.push([0, 1, 2, 3].map((r) => view[r] * x + view[4 + r] * y + view[8 + r] * z + view[12 + r]).concat(t));
      }
      const strip = [];
      line.forEach((p, i) => {
        const a = line[Math.max(0, i - 1)], c = line[Math.min(SEGMENTS, i + 1)];
        if (a[3] < 0.2 || c[3] < 0.2 || p[3] < 0.2) return;
        let dx = (c[0] / c[3] - a[0] / a[3]) * canvas.width, dy = (c[1] / c[3] - a[1] / a[3]) * canvas.height;
        const n = Math.hypot(dx, dy) || 1, half = (b.width ?? 9) * ratio;
        const [ox, oy] = [-dy / n * half / canvas.width * p[3], dx / n * half / canvas.height * p[3]];
        for (const side of [-1, 1]) strip.push([p[0] + ox * side, p[1] + oy * side, p[2], p[3], side, p[4], ...b.color, b.strength ?? 1]);
      });
      for (let i = 0; i + 3 < strip.length; i += 2) out.push(...strip[i], ...strip[i + 1], ...strip[i + 2], ...strip[i + 1], ...strip[i + 3], ...strip[i + 2]);
    }
    if (!out.length) return;
    gl.useProgram(beam.id);
    gl.uniform1f(beam.now, now % 1000);
    gl.bindVertexArray(beamBuffer.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, beamBuffer.data);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.DYNAMIC_DRAW);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, out.length / FLOATS);
  }
  function drawPlate(p, view, light) {
    if (light < 0.01) return;
    const { width: w, height: h } = p.art, corners = [[0, 0], [0, h], [w, 0], [w, h]].flatMap(([x, y]) => [...on(p, x, y), x / w, y / h]);
    gl.useProgram(glass.id);
    gl.uniformMatrix4fv(glass.view, false, view);
    gl.uniform1f(glass.light, light);
    gl.bindTexture(gl.TEXTURE_2D, p.texture);
    gl.bindVertexArray(glassBuffer.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, glassBuffer.data);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.DYNAMIC_DRAW);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // The loop stops when nothing is moving, so an open page costs nothing.
  let running = false, last = 0, awake = 0, ratio = Math.min(devicePixelRatio, 2), slow = 0;
  function wake() {
    awake = performance.now() + (still ? 50 : 2600);
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
  }
  function frame(time) {
    const step = Math.min(0.05, Math.max(0, (time - last) / 1000)), now = performance.now() / 1000;
    slow = time - last > 34 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 24 && ratio > 1) { ratio = Math.max(1, ratio * 0.75); slow = 0; }
    last = time;
    const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ease = still ? 1 : 1 - Math.exp(-step * pace), quick = still ? 1 : 1 - Math.exp(-step * 5);
    let moving = 0;
    for (const key in goal) { const gap = goal[key] - camera[key]; camera[key] += gap * ease; moving += Math.abs(gap); }
    pointer.x += (pointer.gx - pointer.x) * quick; pointer.y += (pointer.gy - pointer.y) * quick;
    dim += (dimGoal - dim) * ease;
    for (const p of plates) p.light += (p.goal - p.light) * quick;

    const view = viewMatrix();
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.016, 0.043, 0.037, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    if (field.count && dim > 0.02) {
      gl.useProgram(dots.id);
      gl.uniformMatrix4fv(dots.view, false, view);
      gl.uniform1f(dots.terms, field.terms);
      gl.uniform1f(dots.now, now);
      gl.uniform1f(dots.scale, h / Math.tan(FOV / 2));
      gl.uniform1f(dots.dim, dim);
      gl.uniform2fv(dots.corner, field.corner);
      gl.uniform1fv(dots["shown[0]"], field.shown);
      gl.bindVertexArray(fieldVao);
      // The brightest point wins, so crowded points keep their colour.
      gl.blendEquation(gl.MAX);
      gl.drawArrays(gl.POINTS, 0, field.count);
      gl.blendEquation(gl.FUNC_ADD);
      drawPlate(labels, view, Math.max(0, dim - 0.6) * 2.5);
    }
    plates.forEach((p) => drawPlate(p, view, p.light));
    drawBeams(view, now);
    if (moving > 0.004 || performance.now() < awake) requestAnimationFrame(frame);
    else running = false;
  }
  addEventListener("resize", wake);
  if (!still) addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    pointer.gx = e.clientX / innerWidth * 2 - 1; pointer.gy = e.clientY / innerHeight * 2 - 1;
    wake();
  });
  return {
    plates, field, look, setBeams, setField, sendStates, spot, on, upload, wake,
    get labels() { return labels; },
    show(tile) { field.shown[tile] = still ? -1 : performance.now() / 1000; },
    hide(tile) { field.shown[tile] = 1e9; },
  };
}
