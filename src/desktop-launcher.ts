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
   * current user, so that they can be opened with a double-click, and adds
   * "Convert to Aseprite" and "Convert to .piskel" to the right-click menu of
   * .piskel and Aseprite files. Windows runs these once per selected file, at
   * the same time: each run of a small script (convert.js, in the data folder)
   * adds its file to a queue, then starts Piskel with the "convert-queue"
   * command, which converts the queued files next to them in one go, without
   * opening a window. "convert <files>" converts files directly.
   */
  const EDITOR_PAGE = "index.html";
  // Name of the editor URL parameter holding the path of the file to open.
  const OPEN_FILE_PARAM = "open";
  const PISKEL_EXTENSION = ".piskel";
  const ASEPRITE_EXTENSIONS = [".aseprite", ".ase"];
  // First argument of the command converting files, from the right-click menu.
  const CONVERT_COMMAND = "convert";
  // Argument converting the files queued by the right-click menu script.
  const CONVERT_QUEUE_COMMAND = "convert-queue";
  // Files selected together arrive one by one: wait for the next one this
  // long before converting.
  const CONVERT_BATCH_DELAY = 700;
  // How long to wait for the right-click menu script to release the queue.
  const CONVERT_QUEUE_RETRY_DELAY = 200;
  // How long a conversion notification shows before Piskel quits.
  const CONVERT_NOTIFICATION_DELAY = 4000;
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

  // Files queued by the right-click menu, one path per line.
  const convertQueuePath = path.resolve(nw.App.dataPath, "convert-queue.txt");
  // The right-click menu script, which adds a file to the queue.
  const convertScriptPath = path.resolve(nw.App.dataPath, "convert.js");

  let hasOpenedEditor = false;
  // Conversions in progress, which keep the application running.
  let isConverting = false;
  // Files to convert at the end of the batch delay.
  let filesToConvert: string[] = [];
  // Results of the conversions, notified at the end of the batch.
  let convertedFiles: string[] = [];
  let conversionErrors: string[] = [];
  let conversionTimer: number | undefined;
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
        !isConverting &&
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
        // In the middle of the screen, rather than in its top left corner.
        position: "center",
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

  /** Split a command line into arguments; paths with spaces are quoted. */
  const splitCommandLine = function (commandLine: string): string[] {
    if (fs.existsSync(commandLine)) {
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
    return tokens;
  };

  /**
   * The arguments of an "open" event. NW.js documents a whole command line,
   * but some versions give an array of them: accept both.
   */
  const parseOpenEvent = function (args: unknown): string[] {
    const commandLines = Array.isArray(args) ? args : [args];
    let tokens: string[] = [];
    commandLines.forEach(function (commandLine: unknown) {
      tokens = tokens.concat(splitCommandLine(String(commandLine)));
    });
    return tokens;
  };

  const isConvertibleFile = function (filePath: string): boolean {
    const lowerCase = filePath.toLowerCase();
    const extensions = [PISKEL_EXTENSION].concat(ASEPRITE_EXTENSIONS);
    const hasExtension = extensions.some(function (extension) {
      return lowerCase.endsWith(extension);
    });
    return hasExtension && fs.existsSync(filePath);
  };

  /** Show a system notification, when the system allows it. */
  const notify = function (title: string, body: string): void {
    try {
      new Notification(title, { body: body });
    } catch (e) {
      log("Could not show a notification: " + String(e));
    }
  };

  /** Wait for the next files to convert, then run the given step. */
  const scheduleConversion = function (step: () => void, delay: number): void {
    window.clearTimeout(conversionTimer);
    conversionTimer = window.setTimeout(step, delay);
  };

  /**
   * Take the files out of the right-click menu queue. Returns null while a
   * menu script is still writing to it.
   */
  const takeQueuedFiles = function (): string[] | null {
    if (!fs.existsSync(convertQueuePath)) {
      return [];
    }
    const takenPath = convertQueuePath + "." + Date.now() + ".tmp";
    try {
      fs.renameSync(convertQueuePath, takenPath);
    } catch (e) {
      log("Queue busy: " + String(e));
      return null;
    }
    const bytes = fs.readFileSync(takenPath);
    fs.unlinkSync(takenPath);
    // The menu script writes UTF-16 (with a byte order mark), for accents.
    const isUtf16 = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
    const text = isUtf16
      ? bytes.toString("utf16le", 2)
      : bytes.toString("utf8");
    return text
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim();
      })
      .filter(function (line) {
        return line !== "";
      });
  };

  /** Notify the conversions of a batch, in a single notification. */
  const notifyConversions = function (): void {
    if (convertedFiles.length === 1 && conversionErrors.length === 0) {
      notify(appTitle + ": converted", "Created " + convertedFiles[0]);
    } else if (convertedFiles.length > 0 || conversionErrors.length > 0) {
      const lines = [];
      if (convertedFiles.length > 0) {
        lines.push("Created " + convertedFiles.join(", "));
      }
      notify(
        appTitle +
          ": converted " +
          convertedFiles.length +
          " file(s)" +
          (conversionErrors.length > 0
            ? ", " + conversionErrors.length + " failed"
            : ""),
        lines.concat(conversionErrors).join("\n")
      );
    }
    convertedFiles = [];
    conversionErrors = [];
  };

  /** Quit once the conversions are notified, unless an editor is open. */
  const finishConversions = function (): void {
    if (fs.existsSync(convertQueuePath)) {
      // Files were queued while the notification showed.
      runConversions();
      return;
    }
    isConverting = false;
    if (!hasOpenedEditor) {
      log("Conversion done, quitting");
      isQuitting = true;
      nw.App.quit();
    } else {
      quitIfNoEditor();
    }
  };

  /**
   * Convert the requested and queued files: .piskel files to Aseprite and
   * Aseprite files to .piskel, next to them, with the converter of
   * bin/lib/piskel-convert.js.
   */
  const runConversions = function (): void {
    const queuedFiles = takeQueuedFiles();
    if (queuedFiles === null) {
      scheduleConversion(runConversions, CONVERT_QUEUE_RETRY_DELAY);
      return;
    }
    const files = filesToConvert
      .concat(queuedFiles)
      .map(function (file) {
        return path.resolve(file);
      })
      .filter(function (file, index, all) {
        return all.indexOf(file) === index;
      });
    filesToConvert = [];

    files.forEach(function (file) {
      log("Converting " + file);
      if (!isConvertibleFile(file)) {
        log("Not a .piskel or Aseprite file: " + file);
        conversionErrors.push(path.basename(file) + ": not convertible");
        return;
      }
      try {
        const result = window.piskelConvert.convertFile(file);
        result.warnings.forEach(function (warning) {
          log("Warning: " + warning);
        });
        convertedFiles.push(
          path.basename(result.outputPath) +
            (result.warnings.length > 0
              ? " (" + result.warnings.join(" ") + ")"
              : "")
        );
        log("Created " + result.outputPath);
      } catch (e) {
        log("Could not convert " + file + ": " + String(e));
        conversionErrors.push(path.basename(file) + ": " + String(e));
      }
    });
    notifyConversions();
    // Let the notification show, then quit unless an editor is open.
    scheduleConversion(finishConversions, CONVERT_NOTIFICATION_DELAY);
  };

  /** Convert files, together with the next ones selected with them. */
  const requestConversion = function (files: string[]): void {
    isConverting = true;
    filesToConvert = filesToConvert.concat(files);
    scheduleConversion(runConversions, CONVERT_BATCH_DELAY);
  };

  /**
   * Run Piskel's arguments: "convert <files>" converts files, otherwise each
   * .piskel file opens in an editor window, or an empty one if there is none.
   */
  const runArguments = function (args: string[]): void {
    if (args.indexOf(CONVERT_QUEUE_COMMAND) !== -1) {
      requestConversion([]);
      return;
    }
    const convertIndex = args.indexOf(CONVERT_COMMAND);
    if (convertIndex !== -1) {
      requestConversion(args.slice(convertIndex + 1));
      return;
    }
    // The application itself and its options are not .piskel files.
    const files = findPiskelFiles(args);
    if (files.length === 0) {
      openEditorWindow();
    } else {
      files.forEach(function (file) {
        openEditorWindow(file);
      });
    }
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
    const setValue = function (key: string, name: string, value: string): void {
      const valueArgs = name ? ["/v", name] : ["/ve"];
      childProcess.execFile(
        "reg",
        ["add", classesKey + key].concat(valueArgs, ["/d", value, "/f"]),
        function (err) {
          if (err) {
            log("Could not write registry key " + key + ": " + err.message);
          }
        }
      );
    };
    const setDefaultValue = function (key: string, value: string): void {
      setValue(key, "", value);
    };

    // Right-click menu script, see the top of this file. Paths are escaped to
    // ASCII, as Windows reads scripts in the system code page.
    const toScriptString = function (value: string): string {
      return JSON.stringify(value).replace(/[\u0080-\uffff]/g, function (c) {
        return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
      });
    };
    try {
      fs.writeFileSync(
        convertScriptPath,
        [
          "// Written by " +
            appTitle +
            ": adds the files to convert to a queue,",
          "// then starts " + appTitle + ", which converts the queued files.",
          'var fso = new ActiveXObject("Scripting.FileSystemObject");',
          "var queue = " + toScriptString(convertQueuePath) + ";",
          "for (var i = 0; i < WScript.Arguments.length; i++) {",
          "  // Other copies of this script may be writing to the queue.",
          "  for (var attempt = 0; attempt < 100; attempt++) {",
          "    try {",
          "      var file = fso.OpenTextFile(queue, 8, true, -1);",
          "      file.WriteLine(WScript.Arguments(i));",
          "      file.Close();",
          "      break;",
          "    } catch (e) {",
          "      WScript.Sleep(20);",
          "    }",
          "  }",
          "}",
          'new ActiveXObject("WScript.Shell").Run(' +
            toScriptString('"' + exePath + '" ' + CONVERT_QUEUE_COMMAND) +
            ", 0, false);",
          ""
        ].join("\r\n")
      );
    } catch (e) {
      log("Could not write the conversion script: " + String(e));
    }

    // Right-click menu entries. SystemFileAssociations adds them whatever
    // program opens the files, Aseprite included.
    const addConvertMenu = function (extension: string, label: string): void {
      const menuKey =
        "SystemFileAssociations\\" +
        extension +
        "\\shell\\" +
        appTitle +
        ".Convert";
      setDefaultValue(menuKey, label);
      setValue(menuKey, "Icon", '"' + exePath + '",0');
      setDefaultValue(
        menuKey + "\\command",
        'wscript.exe //B //Nologo "' + convertScriptPath + '" "%1"'
      );
    };
    addConvertMenu(PISKEL_EXTENSION, "Convert to Aseprite (" + appTitle + ")");
    ASEPRITE_EXTENSIONS.forEach(function (extension) {
      addConvertMenu(extension, "Convert to .piskel (" + appTitle + ")");
    });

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

  // For the "Create a new sprite" button of the editor windows (main.ts).
  window.piskelOpenEditor = function (): void {
    openEditorWindow();
  };

  nw.App.on("open", function (args: unknown) {
    log("Open event (" + typeof args + "): " + JSON.stringify(args));
    try {
      // Started again without a file, Piskel opens an empty editor.
      runArguments(parseOpenEvent(args));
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
  const isConversion =
    nw.App.argv.indexOf(CONVERT_COMMAND) !== -1 ||
    nw.App.argv.indexOf(CONVERT_QUEUE_COMMAND) !== -1;
  if (isConversion || startupFiles.length > 0) {
    runArguments(nw.App.argv);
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
