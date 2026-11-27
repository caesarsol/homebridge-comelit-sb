// [seconds, progress %]; not a tuple type, which crashes the project's @typescript-eslint/parser 2.x
export type CurvePoint = number[];

/**
 * How far a blind has travelled in one direction, as a percentage of the way (0 at the start,
 * 100 at the end stop), at each second since it left the start. Roller blinds are not linear:
 * the roll changes diameter, and the slats open or close at one end without the edge moving.
 * The curve is a monotone cubic through the measured points (Fritsch-Butland slopes): it
 * passes through each of them and never goes backwards.
 *
 * @example new TravelCurve([[0, 0], [5, 25], [12.3, 50], [20.7, 75], [31.7, 100], [34.7, 100]])
 */
export class TravelCurve {
  readonly total: number;
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly slopes: number[];

  static linear(seconds: number) {
    return new TravelCurve([
      [0, 0],
      [seconds, 100],
    ]);
  }

  constructor(points: CurvePoint[]) {
    this.xs = points.map(p => p[0]);
    this.ys = points.map(p => p[1]);
    const n = points.length;
    const valid =
      n >= 2 &&
      this.xs[0] === 0 &&
      this.ys[0] === 0 &&
      this.ys[n - 1] === 100 &&
      points.every((p, i) => i === 0 || (p[0] > this.xs[i - 1] && p[1] >= this.ys[i - 1]));
    if (!valid) {
      throw new Error(
        `Invalid travel curve ${JSON.stringify(points)}: it must start at [0, 0], end at 100%, ` +
          'and grow with time'
      );
    }
    this.total = this.xs[n - 1];
    const h = this.xs.slice(1).map((x, i) => x - this.xs[i]);
    const d = h.map((dx, i) => (this.ys[i + 1] - this.ys[i]) / dx);
    this.slopes = this.xs.map((_, i) => {
      if (i === 0) {
        return d[0];
      }
      if (i === n - 1) {
        return d[n - 2];
      }
      if (d[i - 1] * d[i] <= 0) {
        return 0;
      }
      return (
        (3 * (h[i - 1] + h[i])) / ((2 * h[i] + h[i - 1]) / d[i - 1] + (h[i] + 2 * h[i - 1]) / d[i])
      );
    });
  }

  /** Progress (0-100) after `seconds` of travel. */
  at(seconds: number): number {
    const { xs, ys, slopes } = this;
    if (seconds <= 0) {
      return 0;
    }
    if (seconds >= this.total) {
      return 100;
    }
    let i = 0;
    while (seconds > xs[i + 1]) {
      i++;
    }
    const h = xs[i + 1] - xs[i];
    const t = (seconds - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * slopes[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * slopes[i + 1]
    );
  }

  /** Earliest second at which the progress reaches `progress`. */
  timeTo(progress: number): number {
    let lo = 0;
    let hi = this.total;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (this.at(mid) >= progress) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return hi;
  }
}
