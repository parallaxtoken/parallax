import type { ReactNode } from 'react';
import { Backdrop } from '@/components/Backdrop';

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Backdrop />
      {children}
    </>
  );
}
