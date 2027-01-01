const maxArray = 1048576;
const maxProducts = 33554432;

// In meadow.h order. Transpose and later operations are plan-only.
const operations = [
  'matmul',
  'add',
  'mul',
  'relu',
  'sigmoid',
  'tanh',
  'softmax',
  'sub',
  'div',
  'min',
  'max',
  'pow',
  'abs',
  'neg',
  'exp',
  'log',
  'sqrt',
  'sin',
  'cos',
  'transpose',
  'reshape',
  'reduceSum',
  'reduceMin',
  'reduceMax',
];
const binary = new Set(['matmul', 'add', 'mul', 'sub', 'div', 'min', 'max', 'pow']);

function matrix(rows, cols) {
  return rows > 0 && cols > 0 && rows <= 65536 && cols <= 65536 && rows * cols <= maxArray;
}

async function openNN() {
  let timer, context;
  try {
    if (!globalThis.navigator?.ml || !globalThis.MLGraphBuilder) return null;
    const opening = navigator.ml.createContext();
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 1500);
    });
    context = await Promise.race([opening, timeout]);
    if (!context) {
      opening.then(
        (late) => late?.destroy?.(),
        () => {},
      );
      return null;
    }
    if (context.createTensor && context.writeTensor && context.readTensor && context.dispatch) {
      const limits = context.opSupportLimits?.();
      const accepts = (t) =>
        (!t?.dataTypes || t.dataTypes.includes('float32')) &&
        (!t?.rankRange || (t.rankRange.min <= 2 && t.rankRange.max >= 2));
      const supported = operations.map((name) => {
        const op = limits?.[name];
        return (
          typeof MLGraphBuilder.prototype[name] === 'function' &&
          (!limits || (op && [op.a, op.b, op.input, op.output].every(accepts)))
        );
      });
      if (accepts(limits?.input) && accepts(limits?.output) && supported.some(Boolean))
        return { context, supported, maxBytes: limits?.maxTensorByteLength ?? Infinity };
    }
  } catch {
    // An unavailable optional backend must not prevent the C fallback from starting.
  } finally {
    clearTimeout(timer);
  }
  context?.destroy?.();
  return null;
}

function descriptor({ rows, cols }) {
  return { dataType: 'float32', shape: [rows, cols] };
}

// Build backwards: WebNN dispatch must receive exactly the inputs reachable from the output.
async function buildNN(context, steps) {
  const builder = new MLGraphBuilder(context);
  const operands = [],
    inputs = [];
  function operand(id) {
    if (operands[id]) return operands[id];
    const step = steps[id];
    const { name, a, b } = step;
    if (step.data) {
      inputs.push(id);
      operands[id] = builder.input(`t${id}`, descriptor(step));
    } else {
      const first = operand(a);
      if (b) operands[id] = builder[name](first, operand(b));
      else if (name === 'softmax') operands[id] = builder.softmax(first, 1);
      else if (name === 'reshape') operands[id] = builder.reshape(first, [step.rows, step.cols]);
      else if (name.startsWith('reduce'))
        operands[id] = builder[name](first, { axes: [1], keepDimensions: true });
      else operands[id] = builder[name](first);
    }
    return operands[id];
  }
  const graph = await builder.build({ out: operand(steps.length - 1) });
  return { graph, inputs };
}

async function runNN(nn, steps) {
  // Values are copied anew for each call; only graph topology and shapes affect compilation.
  const key = JSON.stringify(
    steps.slice(1).map(({ name, a, b, rows, cols }) => [name, a, b, rows, cols]),
  );
  const { context } = nn;
  if (nn.key !== key) {
    const built = await buildNN(context, steps);
    nn.graph?.destroy();
    Object.assign(nn, built, { key });
  }
  const tensors = {};
  let out;
  try {
    for (const id of nn.inputs) {
      const { data } = steps[id];
      const tensor = await context.createTensor({ ...descriptor(steps[id]), writable: true });
      tensors[`t${id}`] = tensor;
      context.writeTensor(
        tensor,
        new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4),
      );
    }
    out = await context.createTensor({ ...descriptor(steps.at(-1)), readable: true });
    context.dispatch(nn.graph, tensors, { out });
    return new Uint8Array(await context.readTensor(out));
  } finally {
    for (const t of Object.values(tensors)) t.destroy();
    out?.destroy();
  }
}

function shader(code, rows, cols, pixels) {
  const split = code.lastIndexOf(';') + 1;
  const value = code.slice(split);
  return `
    @group(0) @binding(0) var<storage, read> a: array<f32>;
    @group(0) @binding(1) var<storage, read> b: array<f32>;
    @group(0) @binding(2) var<storage, read_write> _out: array<${pixels ? 'u32' : 'f32'}>;
    @compute @workgroup_size(256)
    fn main(@builtin(global_invocation_id) _id: vec3u) {
      let i = _id.x;
      if (i >= ${rows * cols}u) { return; }
      let w = ${cols}.0;
      let h = ${rows}.0;
      let x = (f32(i % ${cols}u) + 0.5) / w;
      let y = (f32(i / ${cols}u) + 0.5) / h;
      ${code.slice(0, split)}
      _out[i] = ${pixels ? `pack4x8unorm(${value})` : value};
    }`;
}

function gpuJobs(device, queue) {
  const pipelines = new Map();
  const times = [];
  let layout;
  async function compile(code) {
    // Explicit bindings also work when an expression ignores one or both inputs.
    layout ??= device.createPipelineLayout({
      bindGroupLayouts: [
        device.createBindGroupLayout({
          entries: [0, 1, 2].map((binding) => ({
            binding,
            visibility: GPUShaderStage.COMPUTE,
            buffer: { type: binding === 2 ? 'storage' : 'read-only-storage' },
          })),
        }),
      ],
    });
    times.push(performance.now());
    return device.createComputePipelineAsync({
      layout,
      compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
    });
  }

  return (steps) => {
    const missing = new Set();
    for (const step of steps) if (step?.code && !pipelines.has(step.code)) missing.add(step.code);
    const cutoff = performance.now() - 1000;
    while (times[0] <= cutoff) times.shift();
    if (times.length + missing.size > 8) return 0;

    return queue(async () => {
      const buffers = [];
      function allocate(size, usage) {
        const buffer = device.createBuffer({ size, usage });
        buffers.push(buffer);
        return buffer;
      }
      const { COPY_SRC, COPY_DST, STORAGE, MAP_READ } = GPUBufferUsage;
      device.pushErrorScope('validation');
      device.pushErrorScope('out-of-memory');
      device.pushErrorScope('internal');
      try {
        for (const code of missing) pipelines.set(code, await compile(code));
        const encoder = device.createCommandEncoder();
        // WebGPU initializes buffers to zero; tensor id 0 is a single zero float.
        const values = [allocate(4, STORAGE)];
        for (const { rows, cols, data, code, a, b } of steps.slice(1)) {
          if (data) {
            const input = allocate(data.byteLength, STORAGE | COPY_DST);
            device.queue.writeBuffer(input, 0, data);
            values.push(input);
            continue;
          }
          const pipeline = pipelines.get(code);
          pipelines.delete(code);
          pipelines.set(code, pipeline);
          const output = allocate(rows * cols * 4, STORAGE | COPY_SRC);
          const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [values[a], values[b], output].map((buffer, binding) => ({
              binding,
              resource: { buffer },
            })),
          });
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(Math.ceil((rows * cols) / 256));
          pass.end();
          values.push(output);
        }
        const output = values.at(-1);
        const readback = allocate(output.size, MAP_READ | COPY_DST);
        encoder.copyBufferToBuffer(output, 0, readback, 0, output.size);
        device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        return new Uint8Array(readback.getMappedRange()).slice();
      } finally {
        for (const buffer of buffers) buffer.destroy();
        while (pipelines.size > 8) pipelines.delete(pipelines.keys().next().value);
        const errors = await Promise.all([
          device.popErrorScope(),
          device.popErrorScope(),
          device.popErrorScope(),
        ]);
        const error = errors.find(Boolean);
        if (error) throw Error(error.message);
      }
    });
  };
}

export async function compute({ surface, gpu, buffer, copy, expression, queue, lost, imports }) {
  let submitGPU = gpu && gpuJobs(gpu, queue);
  gpu?.lost?.then(() => {
    submitGPU = null;
  }); // The device owner sends the loss event.
  let nn = null;
  if (['webnn', 'nn', 'supports', 'op', 'reshape'].some((name) => imports.has(name))) {
    nn = await openNN();
    nn?.context.lost?.then(() => {
      nn = null;
      lost();
    });
  }

  const supports = (op) => +!!nn?.supported[op];
  const valid = (ptr, count) => ptr > 0 && ptr % 4 === 0 && ptr + count * 4 <= buffer().byteLength;
  let steps, backend, maps, floats, products;
  function begin() {
    steps = [null];
    backend = null;
    maps = floats = products = 0;
  }
  function reject() {
    steps = null;
    return 0;
  }
  function append(step, ptr) {
    if (!steps || steps.length > 16 || steps.at(-1)?.pixels) return reject();
    if (!step.pixels) {
      const size = step.rows * step.cols;
      floats += size;
      if (!matrix(step.rows, step.cols) || floats > 4194304) return reject();
      if (
        backend === 'nn' &&
        (!nn ||
          size * 4 > nn.maxBytes ||
          steps[step.a]?.data?.byteLength > nn.maxBytes ||
          steps[step.b]?.data?.byteLength > nn.maxBytes)
      )
        return reject();
      if (ptr !== undefined) {
        if (!valid(ptr, size)) return reject();
        step.data = copy(ptr, size * 4);
      }
    }
    return steps.push(step) - 1;
  }
  begin();

  const host = {
    webnn: () => +!!nn,
    supports,
    gpu(ptr, a, length, count) {
      if (
        !submitGPU ||
        length < 0 ||
        length > maxArray ||
        count < 0 ||
        count > maxArray ||
        (length ? !valid(a, length) : a !== 0)
      )
        return 0;
      const parsed = expression(ptr, 'wgsl', 'gpu');
      if (!parsed) return 0;
      const job = [null];
      if (length) job.push({ data: copy(a, length * 4) });
      const rows = count ? 1 : surface.height,
        cols = count || surface.width;
      job.push({
        rows,
        cols,
        a: length ? 1 : 0,
        b: 0,
        code: shader(parsed.code, rows, cols, !count),
      });
      return submitGPU(job);
    },
    nn(op, a, b, rows, cols, inner) {
      if (!supports(op) || op > 18 || !matrix(rows, cols)) return 0;
      const name = operations[op];
      if (name === 'matmul') {
        if (!matrix(rows, inner) || !matrix(inner, cols) || rows * cols * inner > maxProducts)
          return 0;
      } else if (inner !== 0) return 0;
      const na = rows * (inner || cols),
        nb = (inner || rows) * cols;
      if (
        !valid(a, na) ||
        (binary.has(name) ? !valid(b, nb) : b !== 0) ||
        Math.max(na, b ? nb : 0, rows * cols) * 4 > nn.maxBytes
      )
        return 0;
      const job = [null, { rows, cols: inner || cols, data: copy(a, na * 4) }];
      if (b) job.push({ rows: inner || rows, cols, data: copy(b, nb * 4) });
      job.push({ name, rows, cols, a: 1, b: b ? 2 : 0 });
      return queue(() => runNN(nn, job));
    },
    tensor(ptr, rows, cols) {
      return append({ rows, cols }, ptr);
    },
    map(ptr, a, b, rows, cols) {
      if (
        !steps ||
        !submitGPU ||
        backend === 'nn' ||
        ++maps > 8 ||
        (a !== 0 && !steps[a]) ||
        (b !== 0 && !steps[b])
      )
        return reject();
      backend = 'gpu';
      const pixels = rows === 0 && cols === 0;
      if (pixels) {
        rows = surface.height;
        cols = surface.width;
      }
      const parsed = expression(ptr, 'wgsl', 'map');
      if (!parsed) return reject();
      return append({ a, b, rows, cols, pixels, code: shader(parsed.code, rows, cols, pixels) });
    },
    op(op, a, b) {
      const name = operations[op];
      if (
        !supports(op) ||
        backend === 'gpu' ||
        name === 'reshape' ||
        !steps?.[a] ||
        (binary.has(name) ? !steps[b] : b !== 0)
      )
        return reject();
      backend = 'nn';
      let { rows, cols } = steps[a];
      if (name === 'matmul') {
        if (cols !== steps[b].rows) return reject();
        products += rows * cols * steps[b].cols;
        if (products > maxProducts) return reject();
        cols = steps[b].cols;
      } else if (b) {
        const other = steps[b];
        if (
          (rows !== other.rows && rows !== 1 && other.rows !== 1) ||
          (cols !== other.cols && cols !== 1 && other.cols !== 1)
        )
          return reject();
        rows = Math.max(rows, other.rows);
        cols = Math.max(cols, other.cols);
      } else if (name === 'transpose') [rows, cols] = [cols, rows];
      else if (name.startsWith('reduce')) cols = 1;
      return append({ name, a, b, rows, cols });
    },
    reshape(a, rows, cols) {
      if (
        !supports(20) ||
        backend === 'gpu' ||
        !steps?.[a] ||
        rows * cols !== steps[a].rows * steps[a].cols
      )
        return reject();
      backend = 'nn';
      return append({ name: 'reshape', a, rows, cols });
    },
    submit(id) {
      if (!steps || id !== steps.length - 1 || !id || steps[id].data) return reject();
      const job = steps;
      steps = null; // Subsequent frames start a separate plan even while this one is running.
      if (backend === 'gpu') return submitGPU ? submitGPU(job) : 0;
      return nn ? queue(() => runNN(nn, job)) : 0;
    },
  };
  return { host, begin };
}
