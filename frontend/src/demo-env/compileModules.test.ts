import { describe, expect, it } from "vitest";
import { compileBoth } from "./compileModules";

// The smallest valid module: magic and version only.
const empty = () => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).buffer;

describe("compileBoth (demo worker start)", () => {
  it("does not wait on WebAssembly.compile's promise, which WebKit sometimes never settles (CI #228 iPad)", async () => {
    const real = WebAssembly.compile;
    // the engine's async compile as CI #167, #168 and #228 saw it: the promise never settles
    WebAssembly.compile = () => new Promise<WebAssembly.Module>(() => {});
    try {
      const steps: number[] = [];
      const out = compileBoth(empty(), empty(), (d) => steps.push(d)).then(() => "ready");
      const first = await Promise.race([out, new Promise((r) => setTimeout(() => r("stalled"), 500))]);
      expect(first).toBe("ready");
      expect(steps).toEqual([1, 2]);
    } finally {
      WebAssembly.compile = real;
    }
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
