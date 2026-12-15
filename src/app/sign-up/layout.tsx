import type { Metadata } from "next";
import { pageSeo } from "@/lib/seo/pageSeo";

/** Auth pages must never be indexed (applies to every page under /sign-up). */
export const metadata: Metadata = pageSeo("/sign-up");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
