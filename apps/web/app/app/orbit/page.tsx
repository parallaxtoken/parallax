import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { FullOrbitClient } from '@/components/FullOrbitClient';
import { ScrollReveal } from '@/components/Motion';

export const metadata = {
  title: 'Parallax Agent — Parallax',
  description: 'Tell the Parallax Agent to send to multiple accounts at once.',
};

export default function FullOrbitPage() {
  return (
    <main className="mx-auto w-[min(1100px,calc(100%-24px))] py-10 space-y-6">
      <ScrollReveal immediate y={14}>
        <div>
          <Link
            href="/app"
            className="inline-flex items-center gap-1.5 text-xs text-graphite hover:text-ink mb-2"
          >
            <ArrowLeft className="size-3.5" /> Back to Shelf
          </Link>
          <h1 className="font-display mt-1 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            Parallax Agent
          </h1>
        </div>
      </ScrollReveal>

      <FullOrbitClient />
    </main>
  );
}
