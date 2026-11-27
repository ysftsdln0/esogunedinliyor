"use client";

import { useSyncExternalStore } from "react";

function subscribe(onTick: () => void) {
  const id = window.setInterval(onTick, 1000);
  return () => window.clearInterval(id);
}

const getNowSeconds = () => Math.floor(Date.now() / 1000);
const getServerNow = () => null;

type Unit = { label: string; value: number };

function splitDuration(totalSeconds: number): Unit[] {
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [
    { label: "gün", value: days },
    { label: "saat", value: hours },
    { label: "dakika", value: minutes },
    { label: "saniye", value: seconds },
  ];
}

const pad = (n: number) => n.toString().padStart(2, "0");

export function Countdown({ target }: { target: string }) {
  const now = useSyncExternalStore<number | null>(
    subscribe,
    getNowSeconds,
    getServerNow,
  );
  const targetSeconds = Math.floor(Date.parse(target) / 1000);
  const remaining = now === null ? null : Math.max(0, targetSeconds - now);

  if (remaining === 0) {
    return (
      <p className="headline text-[clamp(3rem,12vw,6.5rem)] uppercase">
        Hikâye yayında!
      </p>
    );
  }

  const units = remaining === null ? null : splitDuration(remaining);
  const labels = ["gün", "saat", "dakika", "saniye"];

  return (
    <div
      className="grid grid-cols-4 gap-2 sm:gap-3"
      role="timer"
      aria-live="off"
      aria-label={
        units
          ? units.map((u) => `${u.value} ${u.label}`).join(", ")
          : "Geri sayım yükleniyor"
      }
    >
      {labels.map((label, i) => (
        <div
          key={label}
          className="flex flex-col items-start rounded-2xl bg-ink px-3 pb-3 pt-2 text-lime sm:px-4"
        >
          <span className="headline text-[clamp(2.6rem,11vw,5.5rem)] tabular-nums">
            {units ? pad(units[i].value) : "––"}
          </span>
          <span className="mt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-paper/70">
            {label}
          </span>
        </div>
      ))}
    </div>
  );
}
