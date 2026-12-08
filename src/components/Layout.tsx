import type { ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { CommandPalette } from './CommandPalette';
import { Toasts } from './Toasts';
import { ConfirmDialog } from './ConfirmDialog';

export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 bg-bg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
