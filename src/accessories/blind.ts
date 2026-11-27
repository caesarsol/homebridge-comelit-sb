import { ComelitAccessory } from './comelit';
import { BlindDeviceData, ComelitSbClient, ObjectStatus } from 'comelit-client';
import {
  CharacteristicEventTypes,
  CharacteristicSetCallback,
  PlatformAccessory,
  Service,
} from 'homebridge';
import { ComelitSbPlatform } from '../comelit-sb-platform';
import { TravelCurve } from './travel-curve';
import Timeout = NodeJS.Timeout;

/*
 * Comelit shutters report only their motion (up, down, stopped), never their position, and the
 * actuator powers the motor for a fixed time whatever the position. So the position is estimated
 * from the travel times, and kept in the accessory context across restarts. On the bus, a command
 * in the direction of travel is ignored and the opposite one stops the shutter: a stop is sent
 * only after the bridge confirms the shutter is moving, or it would start it the other way.
 */

type Direction = 1 | -1; // 1 opens (up), -1 closes (down)

interface Motion {
  direction: Direction;
  startedAt: number;
  startTime: number; // seconds along the direction's travel curve when the motion started
}

export interface BlindTravelCurves {
  opening: TravelCurve; // from closed to open
  closing: TravelCurve; // from open to closed
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export class Blind extends ComelitAccessory<BlindDeviceData> {
  static readonly DECREASING = 0;
  static readonly INCREASING = 1;
  static readonly STOPPED = 2;

  static readonly OPEN = 100;
  static readonly CLOSED = 0;

  static readonly OPENING_CLOSING_TIME = 35;
  // The motor reacts 0-0.5 s after a command, depending on the bus cycle: the middle of that
  static readonly COMMAND_LATENCY_MS = 300;
  // Pause between stopping a shutter and starting it the other way
  static readonly REVERSE_PAUSE_MS = 1000;
  // A status change within this time from a command is that command's effect
  static readonly COMMAND_EFFECT_MS = 10000;

  private coveringService: Service;
  private readonly curves: BlindTravelCurves;
  private motion: Motion | null = null;
  private lastCommand: { direction: Direction; at: number } | null = null;
  private stopTimer: Timeout | null = null;

  constructor(
    platform: ComelitSbPlatform,
    accessory: PlatformAccessory,
    client: ComelitSbClient,
    curves: BlindTravelCurves
  ) {
    super(platform, accessory, client);
    this.curves = curves;
    this.log.info(
      `Blind ${this.device.id} opens in ${curves.opening.total} s, closes in ${curves.closing.total} s`
    );
  }

  protected initServices(): Service[] {
    const accessoryInformation = this.initAccessoryInformation();
    const { Characteristic } = this.platform;

    this.coveringService =
      this.accessory.getService(this.platform.Service.WindowCovering) ||
      this.accessory.addService(this.platform.Service.WindowCovering);

    const position = this.savedPosition();
    this.coveringService.setCharacteristic(Characteristic.PositionState, Blind.STOPPED);
    this.coveringService.setCharacteristic(Characteristic.TargetPosition, position);
    this.coveringService.setCharacteristic(Characteristic.CurrentPosition, position);

    this.coveringService
      .getCharacteristic(Characteristic.TargetPosition)
      .on(CharacteristicEventTypes.SET, (target: number, callback: CharacteristicSetCallback) => {
        callback();
        this.moveTo(target).catch(e => this.log.error(`Blind ${this.device.id}: ${e.message}`));
      });

    return [accessoryInformation, this.coveringService];
  }

  public update(data: BlindDeviceData) {
    const status = parseInt(data.status);
    const direction: Direction | null =
      status === ObjectStatus.ON ? 1 : status === ObjectStatus.IDLE ? -1 : null;
    if (direction === null) {
      this.endMotion();
    } else if (!this.motion || this.motion.direction !== direction) {
      this.endMotion();
      const command = this.lastCommand;
      const ours =
        command &&
        command.direction === direction &&
        Date.now() - command.at < Blind.COMMAND_EFFECT_MS;
      this.startMotion(direction, ours ? command.at + Blind.COMMAND_LATENCY_MS : Date.now());
      if (!ours) {
        // Moved by a wall button or a scenario: it runs to the end stop
        this.clearStopTimer();
        this.coveringService
          .getCharacteristic(this.platform.Characteristic.TargetPosition)
          .updateValue(direction === 1 ? Blind.OPEN : Blind.CLOSED);
      }
    }
    this.log.debug(`Blind ${this.device.id} status ${status}, at ${this.currentPosition()}%`);
  }

  private async moveTo(target: number) {
    this.clearStopTimer();
    const position = this.currentPosition();
    if (target === position) {
      if (this.motion) {
        await this.stopAt(position, this.motion.direction);
      }
      return;
    }
    const direction: Direction = target > position ? 1 : -1;
    if (this.motion && this.motion.direction !== direction) {
      // Opposite to the travel: stops the shutter, which still runs for the command's latency
      const stoppedAt = Date.now() + Blind.COMMAND_LATENCY_MS;
      await this.send(direction);
      this.endMotion(this.currentPosition(stoppedAt), true); // HomeKit keeps the requested target
      await sleep(Blind.REVERSE_PAUSE_MS);
    }
    if (!this.motion) {
      await this.send(direction);
      this.startMotion(direction, Date.now() + Blind.COMMAND_LATENCY_MS);
    }
    // 0% and 100% run to the end stop, which also cancels any drift of the estimate
    if (target !== Blind.OPEN && target !== Blind.CLOSED) {
      const curve = this.curveOf(direction);
      const remaining = curve.timeTo(this.progressOf(target, direction)) - this.curveTime();
      // The stop acts after the command's latency too: send it that much earlier
      const delay = Math.max(
        0,
        this.motion.startedAt - Date.now() + remaining * 1000 - Blind.COMMAND_LATENCY_MS
      );
      this.stopTimer = setTimeout(() => {
        this.stopTimer = null;
        this.stopAt(target, direction).catch(e =>
          this.log.error(`Blind ${this.device.id}: ${e.message}`)
        );
      }, delay);
    }
  }

  private async stopAt(target: number, direction: Direction) {
    const moving = (await this.platform.blindStatus(this.device.id)) === this.statusOf(direction);
    if (moving) {
      await this.send(direction === 1 ? -1 : 1);
      this.endMotion(target);
    }
  }

  private async send(direction: Direction) {
    this.lastCommand = { direction, at: Date.now() };
    await this.client.toggleDeviceStatus(
      this.id,
      direction === 1 ? ObjectStatus.ON : ObjectStatus.OFF,
      'shutter'
    );
  }

  private startMotion(direction: Direction, startedAt: number) {
    const startTime = this.curveOf(direction).timeTo(
      this.progressOf(this.currentPosition(), direction)
    );
    this.motion = { direction, startedAt, startTime };
    this.coveringService
      .getCharacteristic(this.platform.Characteristic.PositionState)
      .updateValue(direction === 1 ? Blind.INCREASING : Blind.DECREASING);
  }

  private endMotion(position?: number, silent = false) {
    if (!this.motion) {
      return;
    }
    const final = position ?? this.currentPosition();
    this.motion = null;
    this.accessory.context.position = final;
    this.platform.saveAccessory(this.accessory);
    if (silent) {
      return;
    }
    const { Characteristic } = this.platform;
    this.coveringService.getCharacteristic(Characteristic.CurrentPosition).updateValue(final);
    this.coveringService.getCharacteristic(Characteristic.TargetPosition).updateValue(final);
    this.coveringService.getCharacteristic(Characteristic.PositionState).updateValue(Blind.STOPPED);
    this.log.info(`Blind ${this.device.id} stopped at ${final}%`);
  }

  private currentPosition(at = Date.now()): number {
    if (!this.motion) {
      return this.savedPosition();
    }
    const { direction } = this.motion;
    const progress = this.curveOf(direction).at(this.curveTime(at));
    return Math.round(direction === 1 ? progress : Blind.OPEN - progress);
  }

  /** Seconds along the current motion's travel curve. */
  /** Seconds along the current motion's travel curve, at time `at`. */
  private curveTime(at = Date.now()): number {
    const { startedAt, startTime } = this.motion;
    return startTime + Math.max(0, at - startedAt) / 1000;
  }

  private savedPosition(): number {
    const position = this.accessory.context.position;
    return typeof position === 'number' ? position : Blind.OPEN;
  }

  private curveOf(direction: Direction): TravelCurve {
    return direction === 1 ? this.curves.opening : this.curves.closing;
  }

  /** Share of the way done in `direction` at `position`: opening from 0%, closing from 100%. */
  private progressOf(position: number, direction: Direction): number {
    return direction === 1 ? position : Blind.OPEN - position;
  }

  private statusOf(direction: Direction) {
    return direction === 1 ? ObjectStatus.ON : ObjectStatus.IDLE;
  }

  private clearStopTimer() {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
  }
}
