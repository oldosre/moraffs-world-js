// Borland C++ rand(): the single random stream WORLD uses everywhere.
export class Rng {
  constructor(seed = (Date.now() >>> 0)) { this.s = seed >>> 0; }
  next() { this.s = (Math.imul(this.s, 0x015a4e35) + 1) >>> 0; return (this.s >>> 16) & 0x7fff; }
  /** Borland's scaled idiom: rand() * range / 32768. */
  scaled(range) { return range > 0 ? Math.floor(this.next() * range / 0x8000) : 0; }
  mod(n) { return n > 0 ? this.next() % n : 0; }
  big() { return ((this.next() << 15) | this.next()) >>> 0; }
}
