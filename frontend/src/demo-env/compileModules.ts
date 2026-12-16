// M9 final (CI #167 a1 iPhone, CI #168 a3 iPad): the demo start stopped inside the worker's second
// WebAssembly.compile (initdb), started after the pglite compile had settled; the promise never settled
// and the web process sat at 0% CPU (last step posted: compiled:1/2). Locally, Playwright WebKit 2388 stops
// the same way when a compile of initdb.wasm starts after a compile of pglite.wasm has settled, and did not
// stop once when both compiles start together (/workspace/work/mbsaas/m10/stall). So both modules are
// compiled at the same time: the same bytes and modules, and the same two "compiled" steps (1/2 when the first
// finishes, 2/2 when both have).

type Compile = (bytes: ArrayBuffer) => Promise<WebAssembly.Module>;

/** Compiles pglite.wasm and initdb.wasm together (both compiles start before either is awaited), calls
 * onCompiled(1) and onCompiled(2) as they finish, and returns [pglite module, initdb module]. */
export async function compileBoth(
  pglite: ArrayBuffer,
  initdb: ArrayBuffer,
  onCompiled: (done: number) => void,
  compile: Compile = (b) => WebAssembly.compile(b),
): Promise<[WebAssembly.Module, WebAssembly.Module]> {
  let done = 0;
  const one = (bytes: ArrayBuffer) =>
    compile(bytes).then((m) => {
      onCompiled(++done);
      return m;
    });
  return Promise.all([one(pglite), one(initdb)]);
}
