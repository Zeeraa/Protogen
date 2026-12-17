import { existsSync, readFileSync, writeFileSync } from "fs";
import { Protogen } from "../Protogen";

/**
 * Stores config and functions related to boot animation.
 * This uses a dedicated save file instead of the database since it needs to be available at initial startup
 */
export class BootAnimationManager {
  private readonly protogen: Protogen;
  public readonly settings: BootAnimationSettings;

  constructor(protogen: Protogen) {
    this.protogen = protogen;
    this.settings = {
      playVideo: false,
      showBootLog: true,
      bootLogColor: "#00FF00",
    }
    this.loadSettings();
  }

  public get configFilePath() {
    return this.protogen.dataDirectory + "/boot_animation.json";
  }

  public get bootAnimationFile() {
    return this.protogen.dataDirectory + "/boot_animation.mp4";
  }

  public loadSettings() {
    try {
      const content = readFileSync(this.configFilePath).toString();
      const parsed = JSON.parse(content) as BootAnimationSettings;

      if (parsed.bootLogColor != undefined) {
        this.settings.bootLogColor = parsed.bootLogColor;
      }

      if (parsed.playVideo !== undefined) {
        this.settings.playVideo = parsed.playVideo;
      }

      if (parsed.showBootLog !== undefined) {
        this.settings.showBootLog = parsed.showBootLog;
      }
    } catch (err) {
      console.error("Failed to load boot animation config. Default values will be used", err);
    }
  }

  public saveSettings() {
    writeFileSync(this.configFilePath, JSON.stringify(this.settings, null, 4))
  }

  /**
   * Tries to start playback of the boot animation if its enabled
   * @param force Ignores the option for turning off boot animations
   * @returns true if playback started
   */
  public async playBootAnimation(force = false) {
    if (this.protogen.videoPlaybackManager == null) {
      return false; // Can not play animation without video playback manager
    }

    if (!this.settings.playVideo && !force) {
      return false; // Turned off or no animation set
    }

    if (!existsSync(this.bootAnimationFile)) {
      return false;
    }

    await this.protogen.videoPlaybackManager.playFromFile(this.bootAnimationFile);
    return true;
  }

  public async drawBootLogMessage(message: string) {
    if (!this.settings.showBootLog) {
      return;
    }
    await this.protogen.visor.tryRenderTextFrame(message, this.settings.bootLogColor);
  }
}

interface BootAnimationSettings {
  showBootLog: boolean;
  bootLogColor: string;
  playVideo: boolean;
}
