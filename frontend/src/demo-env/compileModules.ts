// Demo start: compiling pglite.wasm and initdb.wasm in the worker.
// M9 final (CI #167 a1 iPhone, CI #168 a3 iPad): the start stopped inside the worker's second
// WebAssembly.compile (initdb), started after the pglite compile had settled; the promise never settled and the
// web process sat at 0% CPU (last step posted: compiled:1/2). 69f8ed7 started both compiles together, which made
// it rarer, but CI #228 (iPad, 2026-12-20) stopped the same way with both under way: in WebKit the promise of an
// async compile can be lost. So the worker compiles synchronously (new WebAssembly.Module, allowed in a worker for
// any size; the page and its watchdog keep running): there is no promise to lose. Same bytes and modules, and the
// same two "compiled" steps (1/2 after pglite, 2/2 after initdb).

type Compile = (bytes: ArrayBuffer) => WebAssembly.Module;

/** Compiles pglite.wasm, then initdb.wasm, synchronously in the calling (worker) thread, calls onCompiled(1) and
 * onCompiled(2) as each finishes, and returns [pglite module, initdb module]. Rejects on a compile error. */
export async function compileBoth(
  pglite: ArrayBuffer,
  initdb: ArrayBuffer,
  onCompiled: (done: number) => void,
  compile: Compile = (b) => new WebAssembly.Module(b),
): Promise<[WebAssembly.Module, WebAssembly.Module]> {
  const first = compile(pglite);
  onCompiled(1);
  const second = compile(initdb);
  onCompiled(2);
  return [first, second];
}
