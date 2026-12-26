import * as os from 'os';
import { exec, execFile } from "child_process";
import { HardwareAbstractionLayer, AudioDevice } from "../HardwareAbstractionLayer";
import { promisify } from "util";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";
import { Protogen } from '../../Protogen';
import { ReadlineParser, SerialPort } from 'serialport';
import { cyan, magenta } from 'colors';
import { Observable, Subject } from 'rxjs';
import { HardwareType } from '../HardwareType';

export const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/**
 * The standard hardware implementation using a Raspberry PI 4, Raspberry pi Pico and FlaschenTaschen.
 */
export class StandardHardwareImplementation extends HardwareAbstractionLayer {
  private serialPort: string;
  private serialBaudRate: number;
  private serial: SerialPort | null = null;
  private boopSensorSubject = new Subject<boolean>();
  private enableSerial: boolean;

  constructor(protogen: Protogen, serialPort: string, serialBaudRate: number, enableSerial: boolean) {
    super(protogen);
    this.serialPort = serialPort;
    this.serialBaudRate = serialBaudRate;
    this.enableSerial = enableSerial;
  }

  public get hardwareType(): HardwareType {
    return HardwareType.STANDARD;
  }

  public connectSerial() {
    if (!this.enableSerial) {
      this.protogen.logger.info("StandardHardwareImplementation", "Serial connection is disabled");
      return;
    }

    if (this.serial != null) {
      if (this.serial.isOpen) {
        this.protogen.logger.info("StandardHardwareImplementation", "Closing existing existing serial connection");
        this.serial.close();
      }
    }

    this.protogen.logger.info("StandardHardwareImplementation", "Starting connection on port " + magenta(this.serialPort) + " with baud rate " + cyan(String(this.serialBaudRate)));
    this.serial = new SerialPort({
      path: this.serialPort,
      baudRate: this.serialBaudRate,
    });

    const parser = this.serial.pipe(new ReadlineParser({ delimiter: '\n' }));

    parser.on('data', (data: any) => {
      const string = String(data);
      if (string.startsWith("OK:RGB")) {
        return;
      }

      if (string.startsWith("OK:TEXT")) {
        return;
      }

      if (string.startsWith("BOOP:")) {
        //console.debug("Raw boop state value: " + string.split(":")[1].toLowerCase().trim());
        const state = string.split(":")[1].toLowerCase().trim() == "true";
        this.boopSensorSubject.next(state);
        return;
      }

      this.protogen.logger.info("StandardHardwareImplementation", `Received serial message: ${cyan(string)}`);
    });

    this.serial.on('open', () => {
      this.protogen.logger.info("StandardHardwareImplementation", 'Serial Port Opened');
    });

    this.serial.on('error', (err) => {
      this.protogen.logger.error("StandardHardwareImplementation", "Error in serial connection: " + err.message);
    });

    this.serial.on('close', () => {
      this.protogen.logger.warn("StandardHardwareImplementation", "Serial connection closed");
    });
  }

  public serialWrite(data: string) {
    if (!this.enableSerial) {
      return false;
    }

    if (this.serial != null) {
      if (this.serial.isOpen) {
        this.serial.write(data + "\n", (err) => {
          if (err) {
            return console.error(err);
          }
        });
        return true;
      }
    }
    return false;
  }

  public async init() {
    this.connectSerial();
  }

  public async shutdown(): Promise<void> {
    await execAsync("sudo -n systemctl poweroff");
  }

  public async getCPUTemperature(): Promise<number> {
    try {
      const { stdout } = await execAsync('vcgencmd measure_temp');
      const temp = parseFloat(stdout.replace('temp=', '').replace("'C\n", ''));
      return temp;
    } catch (error) {
      console.error('Error getting temperature:', error);
      return -1;
    }
  }

  public async getCPUUsage(): Promise<number> {
    const cpus = os.cpus();
    const startUsage = cpus.map(cpu => cpu.times);

    // Wait for a short period to get a better snapshot
    await new Promise(resolve => setTimeout(resolve, 100));

    const endUsage = os.cpus().map(cpu => cpu.times);

    const totalStart = startUsage.reduce((total, cpu) => {
      total.user += cpu.user;
      total.nice += cpu.nice;
      total.sys += cpu.sys;
      total.idle += cpu.idle;
      total.irq += cpu.irq;
      return total;
    }, { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 });

    const totalEnd = endUsage.reduce((total, cpu) => {
      total.user += cpu.user;
      total.nice += cpu.nice;
      total.sys += cpu.sys;
      total.idle += cpu.idle;
      total.irq += cpu.irq;
      return total;
    }, { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 });

    const totalTime = (totalEnd.user + totalEnd.nice + totalEnd.sys + totalEnd.idle + totalEnd.irq) -
      (totalStart.user + totalStart.nice + totalStart.sys + totalStart.idle + totalStart.irq);

    const idleTime = totalEnd.idle - totalStart.idle;

    const usage = ((totalTime - idleTime) / totalTime) * 100;
    return parseFloat(usage.toFixed(2));
  }

  public async getRAMUsage(): Promise<number> {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const usage = (usedMem / totalMem) * 100;
    return parseFloat(usage.toFixed(2));
  }

  public async getOSVersion(): Promise<string> {
    try {
      const { stdout } = await execAsync('cat /etc/os-release');
      const releaseMatch = stdout.match(/PRETTY_NAME="([^"]+)"/);
      return releaseMatch ? releaseMatch[1] : 'Unknown';
    } catch (error) {
      console.error('Error getting OS version:', error);
      return 'Unknown';
    }
  }

  public setVolume(level: number): Promise<void> {
    return this.setAlsaVolume(level);
  }

  public async getVolume(): Promise<number> {
    const control = await this.getAlsaVolumeControl();
    const { stdout } = await execFileAsync("amixer", ["sget", control]);
    const volumeMatch = stdout.match(/\[(\d+(?:\.\d+)?)%\]/);
    if (!volumeMatch) {
      throw new Error(`Could not parse ALSA volume for mixer control "${control}"`);
    }
    return Math.round(parseFloat(volumeMatch[1]));
  }

  private async setAlsaVolume(level: number): Promise<void> {
    if (level < 0 || level > 100) {
      throw new Error('Volume level must be between 0 and 100');
    }

    const control = await this.getAlsaVolumeControl();
    await execFileAsync("amixer", ["sset", control, `${level}%`]);
  }

  private async getAlsaVolumeControl(): Promise<string> {
    const { stdout } = await execFileAsync("amixer", ["scontrols"]);
    const controls = [...stdout.matchAll(/Simple mixer control '(.+)',\d+/g)]
      .map(match => match[1]);
    const preferredControls = ["Master", "PCM", "Speaker", "Headphone"];
    const orderedControls = [
      ...preferredControls.filter(control => controls.includes(control)),
      ...controls.filter(control => !preferredControls.includes(control)),
    ];

    for (const control of orderedControls) {
      const { stdout: controlOutput } = await execFileAsync("amixer", ["sget", control]);
      if (/\bPlayback\b/.test(controlOutput) && /\[\d+(?:\.\d+)?%\]/.test(controlOutput)) {
        return control;
      }
    }

    throw new Error("No ALSA playback mixer with a volume control is available");
  }

  public async writeToHUD(lines: string[]): Promise<void> {
    this.serialWrite("TEXT:" + lines.join("|"));
  }

  public async getAudioDevices(): Promise<AudioDevice[]> {
    try {
      const devices = await this.listAlsaOutputDevices();
      const configuredDevice = await this.getConfiguredAlsaDevice();
      const defaultDevice = configuredDevice
        ? devices.find(device => device.card === configuredDevice.card && device.device === configuredDevice.device)
        : devices[0];

      return devices.map(({ card: _card, device: _device, ...audioDevice }) => ({
        ...audioDevice,
        isDefault: audioDevice.id === defaultDevice?.id,
      }));
    } catch (error) {
      this.protogen.logger.error("StandardHardwareImplementation", "Error getting audio devices: " + error);
      return [];
    }
  }

  public async setAudioDevice(deviceId: number): Promise<void> {
    const devices = await this.listAlsaOutputDevices();
    const selectedDevice = devices.find(device => device.id === deviceId);
    if (!selectedDevice) {
      throw new Error(`ALSA output device ${deviceId} is not available`);
    }

    const configPath = join(os.homedir(), ".asoundrc");
    let existingConfig = "";
    try {
      existingConfig = await readFile(configPath, "utf8");
    } catch (error) {
      if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "ENOENT") {
        throw error;
      }
    }

    const managedConfig = [
      "# BEGIN PROTOGEN ALSA OUTPUT",
      "pcm.!default {",
      "    type plug",
      "    slave.pcm {",
      "        type hw",
      `        card ${selectedDevice.card}`,
      `        device ${selectedDevice.device}`,
      "    }",
      "}",
      "ctl.!default {",
      "    type hw",
      `    card ${selectedDevice.card}`,
      "}",
      "# END PROTOGEN ALSA OUTPUT",
    ].join("\n");
    const managedConfigPattern = /^# BEGIN PROTOGEN ALSA OUTPUT[\s\S]*?^# END PROTOGEN ALSA OUTPUT\s*/m;
    const updatedConfig = managedConfigPattern.test(existingConfig)
      ? existingConfig.replace(managedConfigPattern, `${managedConfig}\n`)
      : `${existingConfig.trimEnd()}${existingConfig ? "\n\n" : ""}${managedConfig}\n`;

    await writeFile(configPath, updatedConfig);
  }

  private async listAlsaOutputDevices(): Promise<Array<AudioDevice & { card: number; device: number }>> {
    const { stdout } = await execAsync("aplay -l");
    const outputDevicePattern = /^card (\d+): [^[]+ \[([^\]]+)\], device (\d+): [^[]+ \[([^\]]+)\]/gm;
    const devices: Array<AudioDevice & { card: number; device: number }> = [];
    let match: RegExpExecArray | null;

    while ((match = outputDevicePattern.exec(stdout)) !== null) {
      const card = parseInt(match[1], 10);
      const device = parseInt(match[3], 10);
      devices.push({
        id: devices.length,
        name: `${match[2]} - ${match[4]}`,
        isDefault: false,
        card,
        device,
      });
    }

    return devices;
  }

  private async getConfiguredAlsaDevice(): Promise<{ card: number; device: number } | null> {
    const configPath = join(os.homedir(), ".asoundrc");
    let config: string;
    try {
      config = await readFile(configPath, "utf8");
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
        return null;
      }
      throw error;
    }

    const managedConfig = config.match(/^# BEGIN PROTOGEN ALSA OUTPUT\n([\s\S]*?)^# END PROTOGEN ALSA OUTPUT/m)?.[1];
    if (!managedConfig) {
      return null;
    }

    const cardMatch = managedConfig.match(/^\s*card\s+(\d+)\s*$/m);
    const deviceMatch = managedConfig.match(/^\s*device\s+(\d+)\s*$/m);
    if (!cardMatch || !deviceMatch) {
      throw new Error("Protogen ALSA output configuration is invalid");
    }

    return {
      card: parseInt(cardMatch[1], 10),
      device: parseInt(deviceMatch[1], 10),
    };
  }

  public async writeLedData(values: number[]): Promise<void> {
    if (values.length == 0) {
      return;
    }
    const data = "RGB:" + values.join(",");
    this.serialWrite(data);
  }

  public get rawBoopSensorObservable(): Observable<boolean> {
    return this.boopSensorSubject.asObservable();
  }

  public async restartFlaschenTaschen() {
    await execAsync("sudo -n systemctl restart flaschen-taschen");
  }

  public async restartProcess() {
    await execAsync("sudo -n systemctl restart protogen");
  }
}
