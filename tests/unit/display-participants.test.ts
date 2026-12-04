import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ParticipationPanel } from "@/components/landing/HeroMotion";
import { ParticipationCard } from "@/components/story/cards/ArtistCards";
import { SummaryPoster } from "@/components/wrapped/SummaryPoster";
import { displayParticipants, PARTICIPANT_DISPLAY_OFFSET } from "@/config/site";
import { demoCampusStats } from "@/data/demo";

/** Binlik ayırıcı devreye girsin diye: gerçek 1.234, görünen 1.484. */
const campus = { ...demoCampusStats, participants: 1234 };

describe("displayParticipants", () => {
  it("adds the public display offset to the real count", () => {
    expect(PARTICIPANT_DISPLAY_OFFSET).toBe(250);
    expect(displayParticipants(0)).toBe(250);
    expect(displayParticipants(58)).toBe(308);
    expect(displayParticipants(1234)).toBe(1484);
  });
});

describe("public participant count", () => {
  it("shows the offset count on the landing panel", () => {
    const html = renderToStaticMarkup(
      createElement(ParticipationPanel, { participants: 1234, totalMinutes: 0, years: 0 }),
    );
    expect(html).toContain("1.484");
    expect(html).not.toContain("1.234");
  });

  it("keeps the landing empty state tied to the real count", () => {
    const html = renderToStaticMarkup(
      createElement(ParticipationPanel, { participants: 0, totalMinutes: 0, years: 0 }),
    );
    expect(html).toContain("İlk sen ol");
    expect(html).not.toContain("250");
  });

  it("shows the offset count on the story participation card", () => {
    const html = renderToStaticMarkup(createElement(ParticipationCard, { campus }));
    expect(html).toContain("1.484");
    expect(html).not.toContain("1.234");
  });

  it("shows the offset count on the campus summary poster", () => {
    const html = renderToStaticMarkup(
      createElement(SummaryPoster, { kind: "campus", campus, chrome: "poster" }),
    );
    expect(html).toContain("1.484");
    expect(html).not.toContain("1.234");
  });
});
