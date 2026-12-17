import { z } from "zod";
import { AbstractRouter } from "../../AbstractRouter";
import { ProtogenWebServer } from "../../ProtogenWebServer";
import { FlaschenTaschenWriteConfigParams } from "../../../visor/flaschen-taschen/FlaschenTaschen";
import { existsSync, readFileSync } from "fs";
import { KV_Clock24HourFormat, KV_ClockDateColor, KV_ClockShowDate, KV_ClockShowSeconds, KV_ClockTimeColor, KV_EnableSwagger, KV_WorkerKey, KV_WorkerUrl } from "../../../utils/KVDataStorageKeys";
import { decodeRGB, encodeRGBObject, removeTrailingSlash } from "../../../utils/Utils";
import { ClockRenderer, ClockRendererId } from "../../../visor/rendering/renderers/special/ClockRenderer";
import { DefaultWorkerUrl } from "../../../Protogen";
import { SavedVideo } from "../../../database/models/video-player/SavedVideos.model";
import { Equal } from "typeorm";
import { generateVideoSettingsHash } from "../../../video-playback-manager/ProtogenVideoPlaybackManager";
import { generateSHA256 } from "../../../utils/Hashing";
import { VideoCache } from "../../../database/models/video-player/VideoCache.model";
import { cp, rm } from "fs/promises";

export class SystemRouter extends AbstractRouter {
  constructor(webServer: ProtogenWebServer) {
    super(webServer, "/system");

    this.router.get("/logs", async (req, res) => {
      /*
      #swagger.path = '/system/logs'
      #swagger.tags = ['System'],
      #swagger.description = "Get all logs"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while gathering information" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const file = this.protogen.logger.sessionLogFile;
        if (existsSync(file)) {
          const content = readFileSync(file).toString();
          res.send(content);
        } else {
          res.send("");
        }
      } catch (err) {
        this.handleError(err, req, res);
      }
    });

    this.router.get("/network-interfaces", async (req, res) => {
      /*
      #swagger.path = '/system/network-interfaces'
      #swagger.tags = ['System'],
      #swagger.description = "Get network interfaces"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while gathering information" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const interfaceData = this.protogen.networkManager.getNetworkInterfaces();
        res.json(interfaceData);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/session-id", async (_, res) => {
      /*
      #swagger.path = '/system/session-id'
      #swagger.tags = ['System'],
      #swagger.description = "Get the session id"
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      res.send({ sessionId: this.protogen.sessionId });
    });

    this.router.post("/stop", async (_, res) => {
      /*
      #swagger.path = '/system/stop'
      #swagger.tags = ['System'],
      #swagger.description = "Exits the service"
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      setTimeout(() => {
        process.exit(0);
      }, 200);

      res.status(200).send({
        message: "Shutdown scheduled"
      });
    });

    this.router.get("/overview", async (req, res) => {
      /*
      #swagger.path = '/system/overview'
      #swagger.tags = ['System'],
      #swagger.description = "Get system overview"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while gathering information" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const cpuTemperature = await this.protogen.hardwareAbstractionLayer.getCPUTemperature();
        const osVersion = await this.protogen.hardwareAbstractionLayer.getOSVersion();
        const cpuUsage = await this.protogen.hardwareAbstractionLayer.getCPUUsage();
        const ramUsage = await this.protogen.hardwareAbstractionLayer.getRAMUsage();

        const swaggerEnabled = (await this.protogen.database.getData(KV_EnableSwagger)) == "true";

        res.json({
          cpuTemperature: cpuTemperature,
          osVersion: osVersion,
          cpuUsage: cpuUsage,
          ramUsage: ramUsage,
          network: {
            hasConnectivity: this.protogen.networkManager.hasConnectivity,
            ip: this.protogen.networkManager.ip,
            isp: this.protogen.networkManager.isp,
          },
          hudEnabled: this.protogen.hudManager && this.protogen.hudManager.enableHud,
          swaggerEnabled: swaggerEnabled,
          backendVersion: this.protogen.versionNumber,
          bootAnimationSettings: this.protogen.bootAnimationManager.settings,
        });
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.post("/shutdown", async (req, res) => {
      /*
      #swagger.path = '/system/shutdown'
      #swagger.tags = ['System'],
      #swagger.description = "Shutdown the system"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        await this.protogen.hardwareAbstractionLayer.shutdown();
        res.json({});
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.post("/restart", async (req, res) => {
      /*
      #swagger.path = '/system/restart'
      #swagger.tags = ['System'],
      #swagger.description = "Restart the system"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while executing command" }
      #swagger.responses[503] = { description: "Process was not launched with WITH_SYSTEMD set to true. Unable to perform restart" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        if (!this.protogen.config.systemFeatures.systemd) {
          res.status(503).send({ message: "Process was not launched with WITH_SYSTEMD set to true. Unable to perform restart" });
          return;
        }

        res.json({});

        await this.protogen.hardwareAbstractionLayer.restartProcess();
        process.exit(0);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.post("/flaschen-taschen/restart", async (req, res) => {
      /*
      #swagger.path = '/system/flaschen-taschen/restart'
      #swagger.tags = ['System'],
      #swagger.description = "Restart the flaschen-taschen service"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        await this.protogen.flaschenTaschen.restart();
        res.json({});
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/flaschen-taschen/settings", async (req, res) => {
      /*
      #swagger.path = '/system/flaschen-taschen/settings'
      #swagger.tags = ['System'],
      #swagger.description = "Get the flaschen taschen settings"
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        res.json(this.protogen.flaschenTaschen.settings);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.put("/flaschen-taschen/settings", async (req, res) => {
      /*
      #swagger.path = '/system/flaschen-taschen/settings'
      #swagger.tags = ['System'],
      #swagger.description = "Update the flaschen taschen settings and restart the service"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Update flaschen taschen settings',
        schema: {
          ledLimitRefresh: "Max framerate",
          ledSlowdownGpio: "GPIO slowdown value"
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const parsed = FTSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }

        const data = parsed.data;

        const config: FlaschenTaschenWriteConfigParams = {};

        if (data.ledLimitRefresh) {
          config.ledLimitRefresh = data.ledLimitRefresh;
        }

        if (data.ledSlowdownGpio) {
          config.ledSlowdownGpio = data.ledSlowdownGpio;
        }

        this.protogen.flaschenTaschen.writeConfiguration(config);
        await this.protogen.flaschenTaschen.restart();

        res.json({});
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.put("/swagger", async (req, res) => {
      /*
      #swagger.path = '/system/swagger'
      #swagger.tags = ['System'],
      #swagger.description = "Alter swagger settings"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Enable/Disable swagger',
        schema: {
          enabled: true
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const parsed = SwaggerSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }

        const data = parsed.data;

        await this.protogen.database.setData(KV_EnableSwagger, String(data.enabled));

        res.json({});
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/clock-settings", async (req, res) => {
      /*
      #swagger.path = '/system/clock-settings'
      #swagger.tags = ['System'],
      #swagger.description = "Get clock renderer settings"l rgb
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const is24HourFormat = await this.protogen.database.getData(KV_Clock24HourFormat);
        const showSeconds = await this.protogen.database.getData(KV_ClockShowSeconds);
        const showDate = await this.protogen.database.getData(KV_ClockShowDate);
        const timeColor = await this.protogen.database.getData(KV_ClockTimeColor);
        const dateColor = await this.protogen.database.getData(KV_ClockDateColor);

        const data = {
          is24HourFormat: is24HourFormat === "true",
          showSeconds: showSeconds === "true",
          showDate: showDate === "true",
          timeColor: timeColor ? decodeRGB(Number(timeColor)) : null,
          dateColor: dateColor ? decodeRGB(Number(dateColor)) : null,
        };

        res.json(data);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.put("/clock-settings", async (req, res) => {
      /*
      #swagger.path = '/system/clock-settings'
      #swagger.tags = ['System'],
      #swagger.description = "Update clock renderer settings"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[500] = { description: "An error occured while saving config" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Update clock renderer settings',
        schema: {
          is24HourFormat: true,
          showSeconds: true,
          showDate: true,
          timeColor: { r: 255, g: 255, b: 255 },
          dateColor: { r: 255, g: 255, b: 255 },
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const parsed = ClockSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }

        const data = parsed.data;
        const timeColor = encodeRGBObject(data.timeColor);
        const dateColor = encodeRGBObject(data.dateColor);

        await this.protogen.database.setData(KV_Clock24HourFormat, String(data.is24HourFormat));
        await this.protogen.database.setData(KV_ClockShowSeconds, String(data.showSeconds));
        await this.protogen.database.setData(KV_ClockShowDate, String(data.showDate));
        await this.protogen.database.setData(KV_ClockTimeColor, String(timeColor));
        await this.protogen.database.setData(KV_ClockDateColor, String(dateColor));

        const renderer = this.protogen.visor.getRenderer(ClockRendererId) as ClockRenderer | null;
        if (renderer) {
          await renderer.loadSettings();
        }

        res.json(data);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/audio-devices", async (req, res) => {
      /*
      #swagger.path = '/system/audio-devices'
      #swagger.tags = ['System'],
      #swagger.description = "Get available audio output devices"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured while gathering information" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const devices = await this.protogen.hardwareAbstractionLayer.getAudioDevices();
        res.json(devices);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.put("/audio-device", async (req, res) => {
      /*
      #swagger.path = '/system/audio-device'
      #swagger.tags = ['System'],
      #swagger.description = "Set the active audio output device"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Set the active audio device',
        schema: {
          deviceId: 47
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const parsed = AudioDeviceSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }

        await this.protogen.hardwareAbstractionLayer.setAudioDevice(parsed.data.deviceId);
        res.json({});
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/worker-config", async (req, res) => {
      /*
      #swagger.path = '/system/worker-config'
      #swagger.tags = ['System'],
      #swagger.description = "Get remote worker configuration"
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        let keyLength: number | null = null;
        if (this.protogen.remoteWorkerKey) {
          keyLength = this.protogen.remoteWorkerKey.length;
        }

        const data = {
          url: this.protogen.remoteWorkerUrl,
          keyLength,
        };

        res.json(data);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.post("/worker-config", async (req, res) => {
      /*
      #swagger.path = '/system/worker-config'
      #swagger.tags = ['System'],
      #swagger.description = "Update remote worker configuration"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[403] = { description: "Forbidden. No permission" }
      #swagger.responses[500] = { description: "An error occured while executing command" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Update remote worker configuration',
        schema: {
          url: "http://localhost:3005",
          key: "api key here"
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        if (req.auth.isSuperUser !== true) {
          res.status(403).send({ message: "Forbidden: insufficient permissions" });
          return;
        }

        const parsed = WorkerSettingsModel.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }

        const data = parsed.data;
        let cleanUrl = data.url;
        if (cleanUrl) {
          cleanUrl = removeTrailingSlash(cleanUrl.trim());
        }

        await this.protogen.database.setData(KV_WorkerUrl, cleanUrl);
        await this.protogen.database.setData(KV_WorkerKey, data.key);

        this.protogen.remoteWorkerUrl = cleanUrl ?? DefaultWorkerUrl;
        this.protogen.remoteWorkerKey = data.key;

        let keyLength: number | null = null;
        if (this.protogen.remoteWorkerKey) {
          keyLength = this.protogen.remoteWorkerKey.length;
        }

        const result = {
          url: this.protogen.remoteWorkerUrl,
          keyLength,
        };

        res.json(result);
      } catch (err) {
        return this.handleError(err, req, res);
      }
    });

    this.router.get("/boot-animation/settings", async (_, res) => {
      /*
      #swagger.path = '/system/boot-animation/settings'
      #swagger.tags = ['System'],
      #swagger.description = "Get boot animation settings"
      #swagger.responses[200] = { description: "Ok" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      res.json(this.protogen.bootAnimationManager.settings);
    });

    this.router.put("/boot-animation/settings", async (req, res) => {
      /*
      #swagger.path = '/system/boot-animation/settings'
      #swagger.tags = ['System'],
      #swagger.description = "Get boot animation settings"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[500] = { description: "An error occured while saving settings" }

      #swagger.parameters['body'] = {
        in: 'body',
        description: 'Update boot animation settings',
        schema: {
          showBootLog: true,
          bootLogColor: "#00FF00",
          playVideo: true,
        }
      }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const parsed = BootAnimationSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).send({ message: "Bad request: invalid request body", issues: parsed.error.issues });
          return;
        }
        const data = parsed.data;

        this.protogen.bootAnimationManager.settings.bootLogColor = data.bootLogColor;
        this.protogen.bootAnimationManager.settings.playVideo = data.playVideo;
        this.protogen.bootAnimationManager.settings.showBootLog = data.showBootLog;

        this.protogen.bootAnimationManager.saveSettings();
      } catch (err) {
        this.handleError(err, req, res);
      }
    });

    this.router.post("/boot-animation/video/from-saved/:id", async (req, res) => {
      /*
      #swagger.path = '/system/boot-animation/video/from-saved/{id}'
      #swagger.tags = ['System'],
      #swagger.description = "Get boot animation settings"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[400] = { description: "Bad request. See response" }
      #swagger.responses[404] = { description: "Video not found or not downloaded" }
      #swagger.responses[500] = { description: "An error occured while saving settings" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        const videoId = parseInt(req.params.id);
        if (isNaN(videoId)) {
          res.status(400).send({ message: "The provided is in not a valid number" });
          return;
        }

        if (this.protogen.videoPlaybackManager == null) {
          res.status(503).send({ message: "Video playback manager needs to be enabled to fetch video" });
          return;
        }

        const videoRepo = this.protogen.database.dataSource.getRepository(SavedVideo);
        const cacheRepo = this.protogen.database.dataSource.getRepository(VideoCache);

        const video = await videoRepo.findOne({
          where: {
            id: Equal(videoId),
          },
        });

        if (video == null) {
          res.status(404).send({ message: "No video found with the provided id", entryFound: false, cacheFound: false });
          return;
        }

        if (video.isStream) {
          //TODO: correct code
          res.status(404).send({ message: "Can not set a streamed video as boot animation" });
          return;
        }

        const urlHash = generateSHA256(video.url);
        const settingsHash = generateVideoSettingsHash(video.mirrorVideo, video.flipVideo);

        const cacheEntry = await cacheRepo.findOne({
          where: {
            urlHash: Equal(urlHash),
            settingsHash: Equal(settingsHash),
          },
        });

        if (cacheEntry == null) {
          res.status(404).send({ message: "Cache entry not found. Make sure to play the video at least once before trying to set it as boot animation", entryFound: true, cacheFound: false });
          return;
        }

        const cachedVideoFile = this.protogen.videoPlaybackManager.getFullPathFromHash(cacheEntry.hash);
        if (existsSync(cachedVideoFile)) {
          res.status(404).send({ message: "Cache entry found but the video file is missing. Try playing the video again and it should fix this error", entryFound: true, cacheFound: false });
          return;
        }

        await cp(cachedVideoFile, this.protogen.bootAnimationManager.bootAnimationFile);
      } catch (err) {
        this.handleError(err, req, res);
      }
    });

    this.router.delete("/boot-animation/video", async (req, res) => {
      /*
      #swagger.path = '/system/boot-animation/boot-animation/video'
      #swagger.tags = ['System'],
      #swagger.description = "Get boot animation settings"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[500] = { description: "An error occured" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        await rm(this.protogen.bootAnimationManager.bootAnimationFile);
        res.json({});
      } catch (err) {
        this.handleError(err, req, res);
      }
    });

    this.router.post("/boot-animation/test", async (req, res) => {
      /*
      #swagger.path = '/system/boot-animation/boot-animation/test'
      #swagger.tags = ['System'],
      #swagger.description = "Play the boot animation for testing"
      #swagger.responses[200] = { description: "Ok" }
      #swagger.responses[404] = { description: "Playback failed due to animation missing" }
      #swagger.responses[500] = { description: "An error occured" }
      #swagger.responses[503] = { description: "Video playback service unavailable" }

      #swagger.security = [
        {"apiKeyAuth": []},
        {"tokenAuth": []}
      ]
      */
      try {
        if (this.protogen.videoPlaybackManager == null) {
          res.status(503).send({ message: "Video playback manager not enabled. Please update your config to enable it" });
          return;
        }

        const status = this.protogen.bootAnimationManager.playBootAnimation(true);
        if (!status) {
          res.status(404).send({ message: "Could not start playback. Video file is probably missing" })
          return;
        }

        res.json({});
      } catch (err) {
        this.handleError(err, req, res);
      }
    });
  }
}

const BootAnimationSchema = z.object({
  showBootLog: z.boolean(),
  playVideo: z.boolean(),
  bootLogColor: z.string(), //TODO: validate hex color
});

const AudioDeviceSchema = z.object({
  deviceId: z.coerce.number().int(),
});

const ColorSchema = z.object({
  r: z.coerce.number().int().min(0).max(255),
  g: z.coerce.number().int().min(0).max(255),
  b: z.coerce.number().int().min(0).max(255),
});

const ClockSettingsSchema = z.object({
  is24HourFormat: z.boolean(),
  showSeconds: z.boolean(),
  showDate: z.boolean(),
  timeColor: ColorSchema,
  dateColor: ColorSchema,
});

const FTSettingsSchema = z.object({
  ledLimitRefresh: z.coerce.number().int().safe().min(1).max(1000),
  ledSlowdownGpio: z.coerce.number().int().safe().min(0).max(4),
});

const SwaggerSettingsSchema = z.object({
  enabled: z.boolean(),
});

const WorkerSettingsModel = z.object({
  url: z.string().url().nullable(),
  key: z.string().nullable(),
});
