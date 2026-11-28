(function () {
  /**
   * Entry point of the desktop application (NW.js), set as "main" in
   * package.json. This file is compiled to JavaScript and inlined into
   * desktop.html via @@include('desktop-launcher.ts').
   *
   * The launcher window stays hidden for the whole life of the application.
   * It opens one editor window (index.html) per .piskel file the application
   * is started with, or an empty one, and keeps listening for files opened
   * while Piskel is already running: double-clicking a .piskel file opens it in
   * a new editor window. The application quits when the last editor window is
   * closed.
   *
   * On Windows, the launcher also associates .piskel files with Piskel for the
   * current user, so that they can be opened with a double-click.
   */
  const EDITOR_PAGE = "index.html";
  // Name of the editor URL parameter holding the path of the file to open.
  const OPEN_FILE_PARAM = "open";
  const PISKEL_EXTENSION = ".piskel";
  // On macOS, the files the application is started with arrive as "open"
  // events shortly after startup, rather than in the command line.
  const MAC_OPEN_EVENT_DELAY = 500;
  // How often the launcher checks that an editor window is still open.
  const EDITOR_CHECK_INTERVAL = 1000;

  if (typeof window.require === "undefined") {
    // Not running in NW.js: there is nothing to launch, show the editor.
    window.location.replace(EDITOR_PAGE);
    return;
  }

  const nw = window.require("nw.gui");
  const fs = window.require("fs");
  const path = window.require("path");
  const nodeProcess = window.require("process");
  // "MyPiskel", from the manifest: names the windows and the file type.
  const appTitle = nw.App.manifest.window.title;
  const logPath = path.resolve(
    window.require("os").tmpdir(),
    "piskel-desktop.log"
  );

  let hasOpenedEditor = false;
  let isQuitting = false;
  // Editor windows asked for, but not created yet.
  let pendingEditorCount = 0;

  /** Log what the launcher does, to diagnose file opening issues. */
  const log = function (message: string): void {
    try {
      fs.appendFileSync(
        logPath,
        new Date().toISOString() + " " + message + "\n"
      );
    } catch {
      // Logging must never prevent Piskel from starting.
    }
  };

  /**
   * Quit when no editor window is left. The launcher window is hidden, so the
   * application would otherwise keep running, invisible, and catch the next
   * launches of Piskel without showing anything.
   */
  const quitIfNoEditor = function (): void {
    nw.Window.getAll(function (windows) {
      const editors = windows.filter(function (win) {
        try {
          return !win.window.location.pathname.endsWith("/desktop.html");
        } catch {
          // Count a window whose document can't be read as an editor: at
          // worst, the launcher quits a second later.
          return true;
        }
      });
      if (
        !isQuitting &&
        hasOpenedEditor &&
        pendingEditorCount === 0 &&
        editors.length === 0
      ) {
        isQuitting = true;
        log("No editor window left, quitting");
        nw.App.quit();
      }
    });
  };

  const openEditorWindow = function (filePath?: string): void {
    const url = new URL(EDITOR_PAGE, window.location.href);
    if (filePath) {
      url.searchParams.set(OPEN_FILE_PARAM, filePath);
    }

    log("Opening an editor window: " + (filePath || "(new sprite)"));
    hasOpenedEditor = true;
    pendingEditorCount++;
    nw.Window.open(
      url.href,
      {
        title: appTitle,
        icon: "dest/prod/logo.png",
        width: 1000,
        height: 700,
        focus: true,
        // Opened windows inherit some settings of the hidden launcher window,
        // from the manifest: show the editor ones.
        show: true,
        show_in_taskbar: true
      },
      function (win) {
        pendingEditorCount--;
        win.on("closed", function () {
          log("Editor window closed");
          quitIfNoEditor();
        });
      }
    );
  };

  const isPiskelFile = function (filePath: string): boolean {
    return (
      filePath.toLowerCase().endsWith(PISKEL_EXTENSION) &&
      fs.existsSync(filePath)
    );
  };

  const findPiskelFiles = function (args: string[]): string[] {
    return args
      .map(function (arg) {
        return path.resolve(arg);
      })
      .filter(isPiskelFile);
  };

  /**
   * Find the .piskel files in a command line, where paths with spaces are
   * quoted.
   */
  const parseCommandLine = function (commandLine: string): string[] {
    if (isPiskelFile(commandLine)) {
      // A single path, with spaces but no quotes, as on macOS.
      return [commandLine];
    }
    const tokens: string[] = [];
    const tokenRegex = /"([^"]*)"|(\S+)/g;
    let match = tokenRegex.exec(commandLine);
    while (match !== null) {
      tokens.push(match[1] !== undefined ? match[1] : match[2]);
      match = tokenRegex.exec(commandLine);
    }
    // The application itself and its options are not .piskel files.
    return findPiskelFiles(tokens);
  };

  /**
   * Find the .piskel files of an "open" event. NW.js documents a whole
   * command line, but some versions give an array of them: accept both.
   */
  const parseOpenEvent = function (args: unknown): string[] {
    const commandLines = Array.isArray(args) ? args : [args];
    let files: string[] = [];
    commandLines.forEach(function (commandLine: unknown) {
      files = files.concat(parseCommandLine(String(commandLine)));
    });
    return files;
  };

  /**
   * Associate .piskel files with this executable, for the current user only
   * (no administrator rights needed). A .piskel association with another
   * program is left untouched. Development runs, through the generic nw.exe,
   * are skipped.
   */
  const registerWindowsFileAssociation = function (): void {
    const childProcess = window.require("child_process");
    const exePath = nodeProcess.execPath;
    if (path.basename(exePath).toLowerCase() === "nw.exe") {
      return;
    }

    const progId = appTitle + ".piskel";
    const classesKey = "HKCU\\Software\\Classes\\";
    const setDefaultValue = function (key: string, value: string): void {
      childProcess.execFile(
        "reg",
        ["add", classesKey + key, "/ve", "/d", value, "/f"],
        function (err) {
          if (err) {
            log("Could not write registry key " + key + ": " + err.message);
          }
        }
      );
    };

    childProcess.execFile(
      "reg",
      ["query", classesKey + PISKEL_EXTENSION, "/ve"],
      function (err, stdout) {
        // The output is localized, only rely on the value after REG_SZ.
        const match = err ? null : /REG_SZ[ \t]+(\S.*?)[ \t\r]*$/m.exec(stdout);
        const currentProgId = match ? match[1] : "";
        log("Current .piskel association: " + (currentProgId || "(none)"));
        // Windows names "<name>_auto_file" the type it creates when a program
        // is picked with "Open with": take it over, but keep the association
        // of another program that registered .piskel files itself.
        const isOwnedByOtherProgram =
          currentProgId !== "" &&
          currentProgId !== progId &&
          !currentProgId.endsWith("_auto_file");
        if (isOwnedByOtherProgram) {
          return;
        }

        setDefaultValue(progId, appTitle + " sprite");
        setDefaultValue(progId + "\\DefaultIcon", '"' + exePath + '",0');
        setDefaultValue(
          progId + "\\shell\\open\\command",
          '"' + exePath + '" "%1"'
        );
        setDefaultValue(PISKEL_EXTENSION, progId);
      }
    );
  };

  nw.App.on("open", function (args: unknown) {
    log("Open event (" + typeof args + "): " + JSON.stringify(args));
    try {
      const files = parseOpenEvent(args);
      if (files.length === 0) {
        // Piskel was started again without a file: open an empty editor.
        openEditorWindow();
      } else {
        files.forEach(function (file) {
          openEditorWindow(file);
        });
      }
    } catch (e) {
      log("Could not handle the open event: " + String(e));
    }
  });

  log(
    "Started: " +
      nodeProcess.execPath +
      ", arguments: " +
      JSON.stringify(nw.App.argv)
  );
  window.setInterval(quitIfNoEditor, EDITOR_CHECK_INTERVAL);

  const startupFiles = findPiskelFiles(nw.App.argv);
  if (startupFiles.length > 0) {
    startupFiles.forEach(function (file) {
      openEditorWindow(file);
    });
  } else if (nodeProcess.platform === "darwin") {
    window.setTimeout(function () {
      if (!hasOpenedEditor) {
        openEditorWindow();
      }
    }, MAC_OPEN_EVENT_DELAY);
  } else {
    openEditorWindow();
  }

  if (nodeProcess.platform === "win32") {
    registerWindowsFileAssociation();
  }
})();
