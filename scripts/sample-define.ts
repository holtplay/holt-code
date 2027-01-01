// A sample for the frame of going to where a name is given its value.
const LIMIT = 300;

class Counter {
  private count = 0;

  add(step: number): number {
    const count = this.count + step;
    return count > LIMIT ? LIMIT : count;
  }
}

export function total(
  counters: Counter[],
  extra: number,
): number {
  return counters.reduce((sum, each) => {
    return sum + each.add(extra);
  }, 0);
}

enum Mode {
  Idle,
  Busy,
}

export const start = Mode.Busy;
