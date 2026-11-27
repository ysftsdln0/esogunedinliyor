import type { Metadata } from "next";
import { StoryExperience } from "@/components/story/StoryExperience";
import { SITE } from "@/config/site";

export const metadata: Metadata = {
  title: "Kampüs Hikâyesi",
  description: `${SITE.name} ${SITE.year}: ESOGÜ kampüsünün en çok dinlenen sanatçıları, şarkıları, türleri ve fakülte kapışması.`,
};

export default function StoryPage() {
  return <StoryExperience />;
}
