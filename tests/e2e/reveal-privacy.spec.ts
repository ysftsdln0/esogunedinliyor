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
      const payload = (await response.body()).toString("utf8").normalize();
      expect(payload).not.toContain(CAMPUS_LEADER);
      if (path === PERSONAL_CARD_PATH) expect(payload).toContain(PERSONAL_ARTIST);
    }
  });
}

test("/hikaye omits the campus leader from the getStoryData Server Action response", async ({ page }) => {
  let actionStatus: number | undefined;
  let actionContentType: string | undefined;
  let actionBody: Buffer | undefined;

  await page.route("**/hikaye", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.headers()["next-action"]) {
      const response = await route.fetch();
      actionStatus = response.status();
      actionContentType = response.headers()["content-type"];
      actionBody = await response.body();
      await route.fulfill({ response, body: actionBody });
      return;
    }
    await route.continue();
  });

  await page.goto("/hikaye");
  await expect(page.getByText("ESOGÜ’lü katıldı")).toBeVisible();

  expect(actionStatus).toBe(200);
  expect(actionContentType).toContain("text/x-component");
  expect(actionBody).toBeDefined();
  const payload = actionBody!.toString("utf8").normalize();
  expect(payload).toContain('"source":"live"');
  const participantsMatch = payload.match(/"participants":(\d+)/);
  expect(participantsMatch).not.toBeNull();
  expect(Number(participantsMatch![1])).toBeGreaterThanOrEqual(58);
  expect(payload).not.toContain(CAMPUS_LEADER);
});

test("the pre-reveal personal share graphic has no campus rank", async ({ page }) => {
  await page.goto(PERSONAL_CARD_PATH);

  const shareCard = personalShareCard(page);
  await expect(shareCard).toHaveCount(1);
  await expect(shareCard).toContainText(PERSONAL_ARTIST);
  await expect(shareCard).toContainText("Kampüs sırası açılışta belli olacak");
  await expect(shareCard).not.toContainText(/kampüsün\s*#\d+/iu);
});
