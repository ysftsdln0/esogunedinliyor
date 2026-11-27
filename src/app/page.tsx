import { SITE } from "@/config/site";

export default function Home() {
  return (
    <main className="grid min-h-dvh place-items-center bg-lime p-6 text-ink">
      <h1 className="headline text-7xl uppercase">{SITE.name}</h1>
    </main>
  );
}
