"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import {
  ThreadListSidebar,
  ThreadListSidebarSkeleton,
} from "@/components/threads/thread-list-sidebar";
import { useDesktopViewport } from "@/hooks/use-lead-pane";
import { isThreadDetailPath } from "@/lib/nav-items";

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default function ThreadsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isDesktop = useDesktopViewport();
  const isDetail = isThreadDetailPath(pathname);

  if (!isDetail) {
    return children;
  }

  const activeThreadId = safeDecodeSegment(pathname.slice("/threads/".length));

  return (
    <div className="flex min-h-0 flex-1 md:flex-[1_1_100svh] lg:gap-3 lg:px-4">
      {isDesktop ? (
        <aside
          aria-label="Lista de conversaciones"
          className="hidden min-h-0 w-[272px] shrink-0 flex-col lg:flex 2xl:w-[300px]"
        >
          <Suspense fallback={<ThreadListSidebarSkeleton />}>
            <ThreadListSidebar activeThreadId={activeThreadId} />
          </Suspense>
        </aside>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
