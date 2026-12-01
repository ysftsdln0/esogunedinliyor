import { expect, test } from "@playwright/test";
import { CAMPUS_LEADER, PERSONAL_ARTIST, PERSONAL_CARD_PATH, personalShareCard } from "./reveal-fixture";

for (const path of ["/", "/hikaye", PERSONAL_CARD_PATH]) {
  test(`${path} omits the campus leader from pre-reveal HTML and RSC`, async ({ request }) => {
    for (const [contentType, headers] of [
      ["text/html", {}],
      ["text/x-component", { RSC: "1" }],
    ] as const) {
      const response = await request.get(path, { headers });
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toContain(contentType);
      const payload = (await response.text()).normalize();
      expect(payload).not.toContain(CAMPUS_LEADER);
      if (path === PERSONAL_CARD_PATH) expect(payload).toContain(PERSONAL_ARTIST);
    }
  });
}

test("the pre-reveal personal share graphic has no campus rank", async ({ page }) => {
  await page.goto(PERSONAL_CARD_PATH);

  const shareCard = personalShareCard(page);
  await expect(shareCard).toHaveCount(1);
  await expect(shareCard).toContainText(PERSONAL_ARTIST);
  await expect(shareCard).toContainText("Kampüs sırası açılışta belli olacak");
  await expect(shareCard).not.toContainText(/kampüsün\s*#\d+/iu);
});
