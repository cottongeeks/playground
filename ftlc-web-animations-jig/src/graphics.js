const white = { width: 1, height: 1, flags: 0, pixels: new Uint8Array([255, 255, 255, 255]) };
const zeros = new Float32Array(64);
const fullscreen = new Float32Array([
  -1, -1, 0, 1, 1, 1, 1, 1, 3, -1, 0, 1, 1, 1, 1, 1, -1, 3, 0, 1, 1, 1, 1, 1,
]);

function inside([x, y, w, h], width, height) {
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;
}

// Bound raster work before submitting it. With a custom position or a primitive
// crossing the eye plane we can't bound the projection more tightly than the viewport.
function fits({ vertices, indices, mode, viewport, shaders, samples }, budget) {
  const size = mode + 1;
  const length = indices ? indices.length : vertices.length / 8;
  const [, , width, height] = viewport;
  if (mode === 0) return length * samples <= budget;
  for (let i = 0; i < length; i += size) {
    let left = 1,
      right = -1,
      top = 1,
      bottom = -1;
    for (let j = i; j < i + size; j++) {
      const at = (indices ? indices[j] : j) * 8;
      const w = vertices[at + 3];
      if (shaders[0] || w <= 0) {
        left = top = -1;
        right = bottom = 1;
        break;
      }
      const x = vertices[at] / w,
        y = vertices[at + 1] / w;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const dx = Math.min(1, right) - Math.max(-1, left);
    const dy = Math.min(1, bottom) - Math.max(-1, top);
    if (dx < 0 || dy < 0) continue;
    const w = Math.ceil((dx * width) / 2) + 2,
      h = Math.ceil((dy * height) / 2) + 2;
    budget -= samples * (mode === 1 ? w + h : w * h);
    if (budget < 0) return false;
  }
  return true;
}

// Each device has its own pipeline LRU. Count accepted misses (including failed
// compilations), not busy-slot retries or uniform/texture changes.
function renderer(queue, compile, render, dispose) {
  const cache = new Map();
  let starts = [];
  return (key, job) => {
    const now = performance.now();
    const cached = cache.get(key);
    starts = starts.filter((time) => now - time < 1000);
    if (!cached && starts.length >= 8) return 0;
    const accepted = queue(async () => {
      const pipeline = cached || (await compile(job));
      cache.delete(key);
      cache.set(key, pipeline);
      if (cache.size > 8) {
        const oldest = cache.keys().next().value;
        dispose?.(cache.get(oldest));
        cache.delete(oldest);
      }
      return render(job, pipeline);
    });
    if (accepted && !cached) starts.push(now);
    return accepted;
  };
}

export function graphics({ surface, gpu, buffer, copy, expression, queue, lost, imports }) {
  let state;
  function begin() {
    state = {
      shaders: [null, null, null],
      uniforms: zeros,
      texture: white,
      clear: [0, 0, 0, 0, 1],
      blend: 0,
      cull: 0,
      samples: 1,
      compare: 3,
      write: 1,
    };
  }
  begin();
  function store(name, value) {
    state[name] = value;
    return 1;
  }
  function floats(ptr, length) {
    if (!ptr || ptr % 4) return null;
    const bytes = copy(ptr, length * 4);
    const values = new Float32Array(bytes.buffer, bytes.byteOffset, length);
    for (let i = 0; i < length; i++) if (!Number.isFinite(values[i])) return null;
    return values;
  }
  function rect(name, value) {
    // Validate each component now. The canvas may be resized before submission.
    if (!value.every((n, i) => Number.isInteger(n) && n >= (i < 2 ? 0 : 1) && n <= 4096)) return 0;
    return store(name, value);
  }
  const host = {
    shader(stage, ptr) {
      if (stage < 0 || stage > 2 || ptr < 0 || ptr >= buffer().byteLength) return 0;
      if (!ptr) state.shaders[stage] = null;
      else {
        const shader = expression(ptr, 'render', stage);
        if (!shader) return 0;
        state.shaders[stage] = shader;
      }
      return 1;
    },
    uniforms(ptr, length) {
      if (length < 0 || length > 64) return 0;
      const values = new Float32Array(64);
      if (length) {
        const input = floats(ptr, length);
        if (!input) return 0;
        values.set(input);
      }
      return store('uniforms', values);
    },
    attribute(ptr, count) {
      if (count < 0 || count > 65535) return 0;
      if (!count) return store('attributes', null);
      const values = floats(ptr, count * 4);
      return values ? store('attributes', values) : 0;
    },
    texture(ptr, width, height, flags) {
      if (flags & ~3) return 0;
      if (!width && !height) return store('texture', white);
      if (
        !ptr ||
        width < 1 ||
        height < 1 ||
        width > 4096 ||
        height > 4096 ||
        width * height > 4194304
      )
        return 0;
      return store('texture', { width, height, flags, pixels: copy(ptr, width * height * 4) });
    },
    clear(...values) {
      return values.every((v) => v >= 0 && v <= 1) ? store('clear', values) : 0;
    },
    viewport: (...values) => rect('viewport', values),
    scissor: (...values) => rect('scissor', values),
    blend: (n) => (n >= 0 && n <= 3 ? store('blend', n) : 0),
    cull: (n) => (n >= 0 && n <= 2 ? store('cull', n) : 0),
    samples: (n) => (n === 1 || n === 4 ? store('samples', n) : 0),
    depth(compare, write) {
      if (compare < 0 || compare > 7 || (write !== 0 && write !== 1)) return 0;
      state.compare = compare;
      return store('write', write);
    },
  };

  function submit(device, shade, mode, ptr, count, indexPtr, length) {
    const { width, height } = surface;
    const { texture, samples, attributes, blend, cull, compare, write } = state;
    const { flags, width: tw, height: th } = texture;
    const full = [0, 0, width, height];
    const viewport = state.viewport || full,
      scissor = state.scissor || full;
    if (!inside(viewport, width, height) || !inside(scissor, width, height)) return 0;
    if (samples === 4 && (!device.msaa || width * height > 2097152)) return 0;
    if (device.gl1 && flags & 2 && (tw & (tw - 1) || th & (th - 1))) return 0;
    const shaders = state.shaders.map((stage) => stage?.[device.language]);
    if (state.shaders.some((stage, i) => stage && !shaders[i])) return 0;
    const budget = Math.min(67108864, Math.floor(1073741824 / (shaders[2]?.tokens || 1)));
    // Setters replace rather than mutate the copied arrays, so the job survives
    // more setters, Wasm memory growth, resizes and frame resets while queued.
    const job = { ...state, shaders, width, height, viewport, mode, passes: [scissor] };
    if (shade) {
      if (
        !shaders[2] ||
        shaders[0] ||
        shaders[1] ||
        attributes ||
        state.viewport ||
        state.scissor ||
        samples !== 1
      )
        return 0;
      job.vertices = fullscreen;
      const rows = Math.floor(budget / width);
      if (height > rows * 9) return 0;
      job.passes = [];
      for (let y = 0; y < height; y += rows)
        job.passes.push([0, y, width, Math.min(rows, height - y)]);
    } else {
      if (
        mode < 0 ||
        mode > 2 ||
        count < 1 ||
        count > 65535 ||
        length < 0 ||
        length > 196608 ||
        !!length !== !!indexPtr ||
        indexPtr % 2 ||
        (length || count) % (mode + 1) ||
        (attributes && attributes.length !== count * 4)
      )
        return 0;
      job.vertices = floats(ptr, count * 8);
      if (!job.vertices) return 0;
      if (length) {
        const bytes = copy(indexPtr, length * 2);
        job.indices = new Uint16Array(bytes.buffer, bytes.byteOffset, length);
        if (job.indices.some((index) => index >= count)) return 0;
      }
      if (!fits(job, budget)) return 0;
    }
    const key = shaders.map((s) => s?.code);
    if (device.language === 'wgsl') key.push(mode, blend, cull, compare, write, samples);
    return device.submit(JSON.stringify(key), job);
  }

  for (const name of ['gl', 'gl2', 'gpu']) {
    const draw = 'draw_' + name,
      shade = 'shade_' + name,
      check = 'web' + name;
    let device;
    if (imports.has(draw) || imports.has(shade) || (name !== 'gpu' && imports.has(check))) {
      if (name === 'gpu') {
        if (gpu) {
          device = webgpu(gpu, queue);
          gpu.lost.then(() => {
            device = null;
          });
        }
      } else {
        try {
          const canvas = new OffscreenCanvas(1, 1);
          const gl = canvas.getContext(check, { antialias: false, premultipliedAlpha: false });
          if (gl) {
            device = webgl(gl, name === 'gl2', queue);
            canvas.addEventListener('webglcontextlost', () => {
              device = null;
              lost();
            });
          }
        } catch {
          // Optional contexts can be blocked by browser or system policy.
        }
      }
    }
    if (name !== 'gpu') host[check] = () => +!!device;
    host[draw] = (...args) => (device ? submit(device, false, ...args) : 0);
    host[shade] = () => (device ? submit(device, true, 2) : 0);
  }
  return { host, begin };
}

// Isolate locals in each expression and evaluate both vertex stages against
// the unmodified input, even when they use the same local variable names.
function body(shader, fallback) {
  const code = shader?.code || fallback;
  const start = code.lastIndexOf(';') + 1;
  return `${code.slice(0, start)} return ${code.slice(start)};`;
}

function glProgram(gl, modern, shaders) {
  const program = gl.createProgram();
  const header = `${modern ? '#version 300 es' : ''}
    precision highp float;
    uniform float w, h;
    uniform vec4 u[16];
    uniform sampler2D tex;
  `;
  const args = '(vec4 p, vec4 color, vec4 attr)';
  function attach(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, header + source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(
    gl.VERTEX_SHADER,
    `
    ${modern ? 'in' : 'attribute'} vec4 _position, _color, _attr;
    ${modern ? 'out' : 'varying'} vec4 _vcolor, _vattr;
    vec4 _positionStage${args} { ${body(shaders[0], 'p')} }
    vec4 _colorStage${args} { ${body(shaders[1], 'color')} }
    void main() {
      vec4 clip = _positionStage(_position, _color, _attr);
      gl_Position = vec4(clip.xy, 2.0 * clip.z - clip.w, clip.w);
      gl_PointSize = 1.0;
      _vcolor = _colorStage(_position, _color, _attr);
      _vattr = _attr;
    }`,
  );
  attach(
    gl.FRAGMENT_SHADER,
    `
    ${modern ? 'in' : 'varying'} vec4 _vcolor, _vattr;
    ${modern ? 'out vec4 _result;' : ''}
    vec4 _fragmentStage${args} { ${body(shaders[2], 'color')} }
    void main() {
      vec4 p = vec4(gl_FragCoord.x, h - gl_FragCoord.y, gl_FragCoord.zw);
      ${modern ? '_result' : 'gl_FragColor'} = _fragmentStage(p, _vcolor, _vattr);
    }`,
  );
  ['_position', '_color', '_attr'].forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw Error(error || 'WebGL shader failed');
  }
  return program;
}

function webgl(gl, modern, queue) {
  const vertices = gl.createBuffer(),
    attributes = gl.createBuffer(),
    indices = gl.createBuffer();
  const texture = gl.createTexture();
  const msaa = modern && gl.getParameter(gl.MAX_SAMPLES) >= 4;
  const framebuffer = msaa && gl.createFramebuffer();
  const color = msaa && gl.createRenderbuffer(),
    depth = msaa && gl.createRenderbuffer();
  gl.disable(gl.DITHER);
  gl.enable(gl.DEPTH_TEST);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);

  function render(job, program) {
    const { width, height, clear, blend, cull, samples, passes, texture: image } = job;
    const [x, y, w, h] = job.viewport;
    if (gl.canvas.width !== width) gl.canvas.width = width;
    if (gl.canvas.height !== height) gl.canvas.height = height;
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
      throw Error('WebGL drawing buffer unavailable');
    if (samples === 4) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      for (const [target, format, attachment] of [
        [color, gl.RGBA8, gl.COLOR_ATTACHMENT0],
        [depth, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
      ]) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, target);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, width, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, target);
      }
    }
    gl.viewport(x, height - y - h, w, h);
    gl.disable(gl.SCISSOR_TEST);
    gl.depthMask(true);
    gl.clearColor(clear[0], clear[1], clear[2], clear[3]);
    gl.clearDepth(clear[4]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthMask(!!job.write);
    gl.depthFunc(gl.NEVER + job.compare);
    if (cull) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(cull === 1 ? gl.FRONT : gl.BACK);
    } else gl.disable(gl.CULL_FACE);
    if (blend) {
      gl.enable(gl.BLEND);
      if (blend === 1)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else if (blend === 2) gl.blendFunc(gl.ONE, gl.ONE);
      else gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    } else gl.disable(gl.BLEND);
    gl.useProgram(program);
    gl.uniform1f(gl.getUniformLocation(program, 'w'), width);
    gl.uniform1f(gl.getUniformLocation(program, 'h'), height);
    gl.uniform4fv(gl.getUniformLocation(program, 'u[0]'), job.uniforms);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const filter = image.flags & 1 ? gl.LINEAR : gl.NEAREST;
    const wrap = image.flags & 2 ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      image.width,
      image.height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      image.pixels,
    );
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, job.vertices, gl.STREAM_DRAW);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    if (job.attributes) {
      gl.enableVertexAttribArray(2);
      gl.bindBuffer(gl.ARRAY_BUFFER, attributes);
      gl.bufferData(gl.ARRAY_BUFFER, job.attributes, gl.STREAM_DRAW);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, 0);
    } else {
      gl.disableVertexAttribArray(2);
      gl.vertexAttrib4f(2, 0, 0, 0, 0);
    }
    if (job.indices) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, job.indices, gl.STREAM_DRAW);
    }
    const mode = [gl.POINTS, gl.LINES, gl.TRIANGLES][job.mode];
    const stride = width * 4,
      result = new Uint8Array(height * stride);
    for (const [sx, sy, sw, sh] of passes) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(sx, height - sy - sh, sw, sh);
      if (job.indices) gl.drawElements(mode, job.indices.length, gl.UNSIGNED_SHORT, 0);
      else gl.drawArrays(mode, 0, job.vertices.length / 8);
      gl.disable(gl.SCISSOR_TEST);
      if (samples === 4) {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(
          0,
          0,
          width,
          height,
          0,
          0,
          width,
          height,
          gl.COLOR_BUFFER_BIT,
          gl.NEAREST,
        );
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      // readPixels synchronizes each bounded pass. A regular scissored draw
      // still returns the entire cleared image, including outside the scissor.
      const bottom = passes.length === 1 ? 0 : height - sy - sh;
      gl.readPixels(
        0,
        bottom,
        width,
        passes.length === 1 ? height : sh,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        result.subarray(bottom * stride),
      );
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL draw failed');
    }
    const row = new Uint8Array(stride);
    for (let a = 0, b = result.length - stride; a < b; a += stride, b -= stride) {
      row.set(result.subarray(a, a + stride));
      result.copyWithin(a, b, b + stride);
      result.set(row, b);
    }
    return result;
  }
  return {
    language: 'glsl',
    gl1: !modern,
    msaa,
    submit: renderer(
      queue,
      (job) => glProgram(gl, modern, job.shaders),
      render,
      (p) => gl.deleteProgram(p),
    ),
  };
}

function wgsl(shaders) {
  const stage = (i, fallback) => `(p: vec4f, color: vec4f, attr: vec4f) -> vec4f {
    let w = _params.width;
    let h = _params.height;
    let u = _params.values;
    ${body(shaders[i], fallback)}
  }`;
  return `
    struct _Params { values: array<vec4f, 16>, width: f32, height: f32 }
    @group(0) @binding(0) var<uniform> _params: _Params;
    @group(0) @binding(1) var tex: texture_2d<f32>;
    @group(0) @binding(2) var samp: sampler;
    struct _Vertex {
      @builtin(position) p: vec4f,
      @location(0) color: vec4f,
      @location(1) attr: vec4f,
    }
    fn _positionStage${stage(0, 'p')}
    fn _colorStage${stage(1, 'color')}
    fn _fragmentStage${stage(2, 'color')}
    @vertex fn _vertex(@location(0) p: vec4f, @location(1) color: vec4f, @location(2) attr: vec4f) -> _Vertex {
      return _Vertex(_positionStage(p, color, attr), _colorStage(p, color, attr), attr);
    }
    @fragment fn _fragment(v: _Vertex) -> @location(0) vec4f {
      return _fragmentStage(v.p, v.color, v.attr);
    }`;
}

const compares = [
  'never',
  'less',
  'equal',
  'less-equal',
  'greater',
  'not-equal',
  'greater-equal',
  'always',
];
const blends = [
  undefined,
  {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  },
  { color: { dstFactor: 'one' }, alpha: { dstFactor: 'one' } },
  { color: { srcFactor: 'dst' }, alpha: { srcFactor: 'dst-alpha' } },
];

function webgpu(gpu, queue) {
  const format = 'rgba8unorm',
    depthFormat = 'depth24plus';
  let layout;
  function compile(job) {
    const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    layout ??= gpu.createPipelineLayout({
      bindGroupLayouts: [
        gpu.createBindGroupLayout({
          entries: [
            { binding: 0, visibility, buffer: {} },
            { binding: 1, visibility, texture: {} },
            { binding: 2, visibility, sampler: {} },
          ],
        }),
      ],
    });
    const module = gpu.createShaderModule({ code: wgsl(job.shaders) });
    const slot = (shaderLocation, offset) => ({ shaderLocation, offset, format: 'float32x4' });
    return gpu.createRenderPipelineAsync({
      layout,
      vertex: {
        module,
        entryPoint: '_vertex',
        buffers: [
          { arrayStride: 32, attributes: [slot(0, 0), slot(1, 16)] },
          { arrayStride: 16, attributes: [slot(2, 0)] },
        ],
      },
      fragment: {
        module,
        entryPoint: '_fragment',
        targets: [{ format, blend: blends[job.blend] }],
      },
      primitive: {
        topology: ['point-list', 'line-list', 'triangle-list'][job.mode],
        cullMode: ['none', 'front', 'back'][job.cull],
      },
      depthStencil: {
        format: depthFormat,
        depthWriteEnabled: !!job.write,
        depthCompare: compares[job.compare],
      },
      multisample: { count: job.samples },
    });
  }

  async function render(job, pipeline) {
    const { width, height, samples, clear, passes, texture: image } = job;
    const resources = [];
    function keep(resource) {
      resources.push(resource);
      return resource;
    }
    function upload(data, usage) {
      // Whole buffers mapped at creation must be a multiple of four bytes,
      // including when drawing an odd number of 16-bit indices.
      const size = (data.byteLength + 3) & ~3;
      const buffer = keep(gpu.createBuffer({ size, usage, mappedAtCreation: true }));
      new Uint8Array(buffer.getMappedRange()).set(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      );
      buffer.unmap();
      return buffer;
    }
    try {
      const vertex = upload(job.vertices, GPUBufferUsage.VERTEX);
      const attr = upload(
        job.attributes || new Float32Array(job.vertices.length / 2),
        GPUBufferUsage.VERTEX,
      );
      const index = job.indices && upload(job.indices, GPUBufferUsage.INDEX);
      const params = new Float32Array(68);
      params.set(job.uniforms);
      params.set([width, height], 64);
      const uniform = upload(params, GPUBufferUsage.UNIFORM);
      const imageSize = [image.width, image.height];
      const texture = keep(
        gpu.createTexture({
          size: imageSize,
          format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        }),
      );
      gpu.queue.writeTexture(
        { texture },
        image.pixels,
        { bytesPerRow: image.width * 4 },
        imageSize,
      );
      const filter = image.flags & 1 ? 'linear' : 'nearest';
      const wrap = image.flags & 2 ? 'repeat' : 'clamp-to-edge';
      const sampler = gpu.createSampler({
        minFilter: filter,
        magFilter: filter,
        addressModeU: wrap,
        addressModeV: wrap,
      });
      const group = gpu.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 1, resource: texture.createView() },
          { binding: 2, resource: sampler },
        ],
      });
      const size = [width, height],
        usage = GPUTextureUsage.RENDER_ATTACHMENT;
      const target = keep(
        gpu.createTexture({ size, format, usage: usage | GPUTextureUsage.COPY_SRC }),
      );
      const color =
        samples === 1
          ? target
          : keep(gpu.createTexture({ size, format, usage, sampleCount: samples }));
      const depth = keep(
        gpu.createTexture({ size, format: depthFormat, usage, sampleCount: samples }),
      );
      const stride = width * 4,
        bytesPerRow = Math.ceil(stride / 256) * 256;
      const readback = keep(
        gpu.createBuffer({
          size: height * bytesPerRow,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        }),
      );
      for (let i = 0; i < passes.length; i++) {
        const encoder = gpu.createCommandEncoder();
        const last = i === passes.length - 1;
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: color.createView(),
              resolveTarget: samples === 1 ? undefined : target.createView(),
              loadOp: i === 0 ? 'clear' : 'load',
              clearValue: clear.slice(0, 4),
              storeOp: 'store',
            },
          ],
          depthStencilAttachment: {
            view: depth.createView(),
            depthLoadOp: 'clear',
            depthClearValue: clear[4],
            depthStoreOp: 'discard',
          },
        });
        pass.setPipeline(pipeline);
        pass.setViewport(...job.viewport, 0, 1);
        pass.setScissorRect(...passes[i]);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, vertex);
        pass.setVertexBuffer(1, attr);
        if (index) {
          pass.setIndexBuffer(index, 'uint16');
          pass.drawIndexed(job.indices.length);
        } else pass.draw(job.vertices.length / 8);
        pass.end();
        if (last)
          encoder.copyTextureToBuffer({ texture: target }, { buffer: readback, bytesPerRow }, size);
        gpu.queue.submit([encoder.finish()]);
        if (!last) await gpu.queue.onSubmittedWorkDone();
      }
      await readback.mapAsync(GPUMapMode.READ);
      const data = new Uint8Array(readback.getMappedRange());
      const result = new Uint8Array(stride * height);
      for (let y = 0; y < height; y++)
        result.set(data.subarray(y * bytesPerRow, y * bytesPerRow + stride), y * stride);
      readback.unmap();
      return result;
    } finally {
      for (const resource of resources) resource.destroy();
    }
  }

  function checked(run) {
    return queue(async () => {
      gpu.pushErrorScope('out-of-memory');
      gpu.pushErrorScope('internal');
      gpu.pushErrorScope('validation');
      try {
        return await run();
      } finally {
        const errors = await Promise.all([
          gpu.popErrorScope(),
          gpu.popErrorScope(),
          gpu.popErrorScope(),
        ]);
        for (const error of errors) if (error) throw Error(error.message);
      }
    });
  }
  return { language: 'wgsl', msaa: true, submit: renderer(checked, compile, render) };
}
