import { describe, expect, it } from "vitest";
import { ExpiringLru, TrySemaphore } from "../../src/server/bounded";
import { ipv6Hextets, rateLimitSubject } from "../../src/server/rate-limit";

describe("rateLimitSubject", () => {
  it("keeps IPv4 addresses as they are", () => {
    expect(rateLimitSubject("198.51.100.7")).toBe("198.51.100.7");
    expect(rateLimitSubject("10.0.0.1")).toBe("10.0.0.1");
  });

  it("keys IPv6 addresses by their /64 prefix in every spelling", () => {
    const subject = "2001:db8:1:2::/64";
    for (const ip of [
      "2001:db8:1:2::1",
      "2001:0db8:0001:0002:0000:0000:0000:0001",
      "2001:db8:1:2:ffff:ffff:ffff:ffff",
      "2001:DB8:1:2::abcd",
      "2001:db8:1:2::1%eth0",
      "2001:db8:1:2:0:0:192.0.2.1",
    ]) expect(rateLimitSubject(ip), ip).toBe(subject);
    expect(rateLimitSubject("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(rateLimitSubject("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitSubject("fe80::")).toBe("fe80:0:0:0::/64");
  });

  it("treats IPv4-mapped IPv6 as IPv4 and leaves non-IP subjects alone", () => {
    expect(rateLimitSubject("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(rateLimitSubject("::ffff:c633:6407")).toBe("198.51.100.7");
    expect(rateLimitSubject("unknown")).toBe("unknown");
  });

  it("expands IPv6 into eight hextets and rejects invalid input", () => {
    expect(ipv6Hextets("2001:db8::1")).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
    expect(ipv6Hextets("::")).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(ipv6Hextets("1:2:3:4:5:6:7:8")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ipv6Hextets("::ffff:1.2.3.4")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    expect(ipv6Hextets("1.2.3.4")).toBeNull();
    expect(ipv6Hextets("2001:db8:::1")).toBeNull();
    expect(ipv6Hextets("nope")).toBeNull();
  });
});

describe("ExpiringLru", () => {
  it("expires entries after the TTL and evicts the least recently used", () => {
    let clock = 0;
    const lru = new ExpiringLru<string>({ ttlMs: 1_000, maxEntries: 2, now: () => clock });
    lru.set("a", "A");
    lru.set("b", "B");
    expect(lru.get("a")).toBe("A");
    lru.set("c", "C");
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("a")).toBe("A");
    expect(lru.get("c")).toBe("C");
    clock = 999;
    expect(lru.get("a")).toBe("A");
    clock = 1_000;
    expect(lru.get("a")).toBeUndefined();
    expect(lru.size).toBe(1);
  });

  it("rejects invalid options", () => {
    expect(() => new ExpiringLru({ ttlMs: 0, maxEntries: 1 })).toThrow(RangeError);
    expect(() => new ExpiringLru({ ttlMs: 1, maxEntries: 0 })).toThrow(RangeError);
  });
});

describe("TrySemaphore", () => {
  it("never waits: returns null when all slots are taken and frees a slot once per release", () => {
    const semaphore = new TrySemaphore(2);
    const first = semaphore.tryAcquire();
    const second = semaphore.tryAcquire();
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(semaphore.tryAcquire()).toBeNull();
    first?.();
    first?.();
    expect(semaphore.activeCount).toBe(1);
    expect(semaphore.tryAcquire()).not.toBeNull();
    expect(semaphore.tryAcquire()).toBeNull();
    expect(() => new TrySemaphore(0)).toThrow(RangeError);
  });
});
