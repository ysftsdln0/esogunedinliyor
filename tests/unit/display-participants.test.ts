import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ParticipationPanel } from "@/components/landing/HeroMotion";
import { ParticipationCard } from "@/components/story/cards/ArtistCards";
import { SummaryPoster } from "@/components/wrapped/SummaryPoster";
import { displayParticipants, PARTICIPANT_DISPLAY_OFFSET } from "@/config/site";
import { demoCampusStats } from "@/data/demo";

/** Binlik ayırıcı devreye girsin diye: gerçek 1.234. */
const campus = { ...demoCampusStats, participants: 1234 };

describe("displayParticipants", () => {
  it("shows the real count while the display offset is disabled", () => {
    // Katılım klon gönderimlerle (seed:clone) taşınıyor; ofset açılırsa sayı iki kez şişer.
    expect(PARTICIPANT_DISPLAY_OFFSET).toBe(0);
    expect(displayParticipants(0)).toBe(0);
    expect(displayParticipants(58)).toBe(58);
    expect(displayParticipants(1234)).toBe(1234);
  });

  it("keeps the offset mechanism additive", () => {
    for (const real of [0, 58, 1234]) {
      expect(displayParticipants(real)).toBe(real + PARTICIPANT_DISPLAY_OFFSET);
    }
  });
});

describe("public participant count", () => {
  it("shows the display count on the landing panel", () => {
    const html = renderToStaticMarkup(
      createElement(ParticipationPanel, { participants: 1234, totalMinutes: 0, years: 0 }),
    );
    expect(html).toContain("1.234");
  });

  it("keeps the landing empty state tied to the real count", () => {
    const html = renderToStaticMarkup(
      createElement(ParticipationPanel, { participants: 0, totalMinutes: 0, years: 0 }),
    );
    expect(html).toContain("İlk sen ol");
  });

  it("shows the display count on the story participation card", () => {
    const html = renderToStaticMarkup(createElement(ParticipationCard, { campus }));
    expect(html).toContain("1.234");
  });

  it("shows the display count on the campus summary poster", () => {
    const html = renderToStaticMarkup(
      createElement(SummaryPoster, { kind: "campus", campus, chrome: "poster" }),
    );
    expect(html).toContain("1.234");
  });
});
