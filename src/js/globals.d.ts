/// <reference types="vite/client" />
import type { WindowBridge } from "./bridge";
import type { SerializedData } from "./utils/serialization/Deserializer";

export type NwMenu = { createMacBuiltin(name: string): void };
export type NwWindow = {
  menu: NwMenu;
  on(event: "close" | "closed", callback: () => void): void;
  close(force: boolean): void;
  /** The DOM window of the NW.js window. */
  window: Window;
};
export type NwWindowOptions = {
  title?: string;
  icon?: string;
  width?: number;
  height?: number;
  position?: "center" | "mouse" | null;
  focus?: boolean;
  show?: boolean;
  show_in_taskbar?: boolean;
};
export type NwGui = {
  App: {
    /** The package.json of the application. */
    manifest: { name: string; window: { title: string } };
    /** The folder of the application's data. */
    dataPath: string;
    /** Command line arguments of the application, without NW.js' own. */
    argv: string[];
    /**
     * A file was opened with the running application. On Windows and Linux,
     * `args` is the whole command line of the second launch, on macOS the
     * path of the file.
     */
    on(event: "open", callback: (args: unknown) => void): void;
    quit(): void;
  };
  Menu: new (options: { type: "menubar" }) => NwMenu;
  Window: {
    get(): NwWindow;
    getAll(callback: (windows: NwWindow[]) => void): void;
    open(
      url: string,
      options: NwWindowOptions,
      callback: (win: NwWindow) => void
    ): void;
  };
};
export type NodePath = {
  resolve(...paths: string[]): string;
  basename(path: string): string;
};
export type NodeProcess = { execPath: string; platform: string };
export type NodeChildProcess = {
  execFile(
    file: string,
    args: string[],
    callback: (err: Error | null, stdout: string) => void
  ): void;
};
export type NodeOs = { tmpdir(): string };
export type PiskelConverter = {
  convertFile(filePath: string): { outputPath: string; warnings: string[] };
};
export type NodeBuffer = {
  length: number;
  [index: number]: number;
  toString(encoding: string, start?: number): string;
};
export type NodeFs = {
  existsSync(path: string): boolean;
  appendFileSync(path: string, data: string): void;
  writeFileSync(path: string, data: string): void;
  readFileSync(path: string): NodeBuffer;
  renameSync(oldPath: string, newPath: string): void;
  unlinkSync(path: string): void;
  readFile(
    path: string,
    encoding: string,
    callback: (err: Error | null, data: string) => void
  ): void;
  writeFile(
    path: string,
    content: string,
    callback: (err: Error | null) => void
  ): void;
};

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: only an interface can augment Window
  interface Window {
    pskl: WindowBridge;
    piskelReadyCallbacks: Array<() => void>;
    _onPiskelReady: () => void;
    _externalPiskel?: SerializedData;
    process?: object;
    /** Opens an empty editor window, set on the desktop launcher window. */
    piskelOpenEditor?: () => void;
    /** bin/lib/piskel-convert.js, inlined in desktop.html. */
    piskelConvert: PiskelConverter;
    require: {
      (id: "nw.gui"): NwGui;
      (id: "fs"): NodeFs;
      (id: "path"): NodePath;
      (id: "process"): NodeProcess;
      (id: "child_process"): NodeChildProcess;
      (id: "os"): NodeOs;
    };
  }
}
