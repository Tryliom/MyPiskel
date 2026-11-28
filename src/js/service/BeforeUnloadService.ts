import { app } from "@/app";
import type { PublicPiskelController } from "@/controller/piskel/PublicPiskelController";
import { Environment } from "@/utils/Environment";
import { assertInitialized } from "@/utils/core";

export class BeforeUnloadService {
  piskelController: PublicPiskelController;
  // The user already confirmed closing the window, in the NW.js close handler.
  isCloseConfirmed: boolean;

  constructor(piskelController: PublicPiskelController) {
    this.piskelController = piskelController;
    this.isCloseConfirmed = false;
  }

  init(): void {
    if (Environment.detectNodeWebkit()) {
      // Add a dedicated listener to window 'close' event in nwjs environment.
      const win = window.require("nw.gui").Window.get();
      win.on("close", this.onNwWindowClose.bind(this, win));
    }

    window.addEventListener("beforeunload", this.onBeforeUnload.bind(this));
  }

  /**
   * In nw.js environment "onbeforeunload" is not triggered when closing the window.
   * Polyfill the behavior here.
   */
  onNwWindowClose(win: { close: (arg0: boolean) => void }): false | undefined {
    const msg = this.onBeforeUnload();
    if (msg) {
      if (!window.confirm(msg)) {
        return false;
      }
    }
    // Closing unloads the page: don't ask a second time from "beforeunload".
    this.isCloseConfirmed = true;
    win.close(true);
  }

  onBeforeUnload(evt?: BeforeUnloadEvent): string | undefined {
    // Attempt one last backup. Some of it may fail due to the asynchronous
    // nature of IndexedDB.
    assertInitialized(app.backupService, "backupService").backup();
    if (
      !this.isCloseConfirmed &&
      assertInitialized(app.savedStatusService, "savedStatusService").isDirty()
    ) {
      const confirmationMessage =
        "Your current sprite has unsaved changes. Are you sure you want to quit?";

      evt = evt || window.event;
      if (evt) {
        evt.returnValue = confirmationMessage;
      }
      return confirmationMessage;
    }
  }
}
