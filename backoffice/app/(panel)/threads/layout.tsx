"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import {
  ThreadListSidebar,
  ThreadListSidebarSkeleton,
} from "@/components/threads/thread-list-sidebar";
import { isThreadDetailPath } from "@/lib/nav-items";

export default function ThreadsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isDetail = isThreadDetailPath(pathname);

  if (!isDetail) {
    return children;
  }

  const activeThreadId = decodeURIComponent(pathname.slice("/threads/".length));

  return (
    <div className="flex min-h-0 flex-1 md:flex-[1_1_100svh] lg:gap-3 lg:px-4">
      <aside
        aria-label="Lista de conversaciones"
        className="hidden min-h-0 w-[272px] shrink-0 flex-col lg:flex 2xl:w-[300px]"
      >
        <Suspense fallback={<ThreadListSidebarSkeleton />}>
          <ThreadListSidebar activeThreadId={activeThreadId} />
        </Suspense>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
