import { readFileSync, writeFileSync } from "fs";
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
      overrideVolume: null,
      playVideo: false,
      showBootLog: true,
      bootLogColor: "#00FF00",
    }
    this.load();
  }

  public get configFilePath() {
    return this.protogen.dataDirectory + "/boot_animation.json";
  }

  public load() {

    try {
      const content = readFileSync(this.configFilePath).toString();
      const parsed = JSON.parse(content) as BootAnimationSettings;

      if (parsed.bootLogColor != undefined) {
        this.settings.bootLogColor = parsed.bootLogColor;
      }

      if (parsed.overrideVolume !== undefined) {
        this.settings.overrideVolume = parsed.overrideVolume;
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

  public save() {
    writeFileSync(this.configFilePath, JSON.stringify(this.settings, null, 4))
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
  overrideVolume: number | null;
}
