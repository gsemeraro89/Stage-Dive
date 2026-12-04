"use client";
// Next's <Link>, but it prefetches a page only when the visitor shows intent: the pointer enters the
// link, or a finger touches it (owner's audit, 4 Dec 2026). By default Next prefetches every link that
// scrolls into view: on a phone the decades page alone (1,453 links) sent hundreds of requests to a
// 512 MB server for pages nobody opened. Same props as next/link; no styling of its own.
// Pattern from Next's own docs (guides/prefetching.md, "HoverPrefetchLink").
import Link from "next/link";
import { useState, type ComponentProps } from "react";

type Props = ComponentProps<typeof Link>;

export default function IntentLink({ prefetch, onMouseEnter, onTouchStart, ...props }: Props) {
  const [active, setActive] = useState(false);
  return (
    <Link
      {...props}
      // An explicit prefetch={false} stays false; otherwise the default kicks in after intent.
      prefetch={prefetch === false ? false : active ? (prefetch ?? null) : false}
      onMouseEnter={(e) => {
        setActive(true);
        onMouseEnter?.(e);
      }}
      onTouchStart={(e) => {
        setActive(true);
        onTouchStart?.(e);
      }}
    />
  );
}
