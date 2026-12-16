import { describe, expect, it } from "vitest";
import { compileBoth } from "./compileModules";

// The smallest valid module: magic and version only.
const empty = () => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

describe("compileBoth (demo worker start)", () => {
  it("starts the initdb compile before the pglite compile has settled", async () => {
    const calls: string[] = [];
    const pending: Array<() => void> = [];
    const a = empty();
    const b = empty();
    const compile = (bytes: ArrayBuffer) => {
      calls.push(bytes === a ? "pglite" : "initdb");
      return new Promise<WebAssembly.Module>((resolve) => pending.push(() => resolve(new WebAssembly.Module(bytes))));
    };
    const steps: number[] = [];
    const out = compileBoth(a, b, (d) => steps.push(d), compile);
    await Promise.resolve();
    // Both compiles are under way and neither has settled.
    expect(calls).toEqual(["pglite", "initdb"]);
    expect(steps).toEqual([]);
    pending[1](); // initdb finishes first
    await new Promise((r) => setTimeout(r, 0));
    expect(steps).toEqual([1]);
    pending[0]();
    const [m1, m2] = await out;
    expect(steps).toEqual([1, 2]);
    expect(m1).toBeInstanceOf(WebAssembly.Module);
    expect(m2).toBeInstanceOf(WebAssembly.Module);
  });

  it("returns the modules in the order given, compiled by the engine", async () => {
    const steps: number[] = [];
    const [m1, m2] = await compileBoth(empty(), empty(), (d) => steps.push(d));
    expect(WebAssembly.Module.exports(m1)).toEqual([]);
    expect(WebAssembly.Module.exports(m2)).toEqual([]);
    expect(steps).toEqual([1, 2]);
  });

  it("fails the start when either compile fails", async () => {
    await expect(compileBoth(empty(), new Uint8Array([1, 2, 3]).buffer, () => {})).rejects.toBeInstanceOf(WebAssembly.CompileError);
  });
});
