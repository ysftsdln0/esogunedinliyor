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
    { label: "Gün", value: days },
    { label: "Saat", value: hours },
    { label: "Dakika", value: minutes },
    { label: "Saniye", value: seconds },
  ];
}

const pad = (n: number) => n.toString().padStart(2, "0");

const BOX_SHADOWS = ["#c6f432", "#ff4fb6", "#ff7a1a", "#f4f1ea"] as const;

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
      <p className="headline text-[clamp(3rem,12vw,6.5rem)] uppercase text-lime">
        Hikâye yayında
      </p>
    );
  }

  const units = remaining === null ? null : splitDuration(remaining);
  const labels = ["Gün", "Saat", "Dakika", "Saniye"];

  return (
    <div
      className="grid grid-cols-4 gap-3"
      role="timer"
      aria-live="off"
      aria-label={
        units
          ? units.map((u) => `${u.value} ${u.label.toLocaleLowerCase("tr-TR")}`).join(", ")
          : "Geri sayım yükleniyor"
      }
    >
      {labels.map((label, i) => {
        const display = units ? pad(units[i].value) : "––";
        const isSeconds = i === 3;
        return (
          <div
            key={label}
            style={{ boxShadow: `4px 4px 0 ${BOX_SHADOWS[i]}` }}
            className={`flex flex-col items-start overflow-hidden rounded-xl border-2 border-ink px-3 py-3 sm:px-4 sm:py-4 ${
              isSeconds ? "bg-pink text-ink" : "bg-ink text-lime"
            }`}
          >
            <span
              key={isSeconds ? display : label}
              className={`headline text-[clamp(2.5rem,10vw,5rem)] tabular-nums ${
                isSeconds && units !== null ? "animate-tick-pop" : ""
              }`}
            >
              {display}
            </span>
            <span
              className={`mt-2 text-xs font-semibold ${
                isSeconds ? "text-ink/80" : "text-paper/75"
              }`}
            >
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
