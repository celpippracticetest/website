"use client";

import { ErrorBoundary } from "react-error-boundary";
import PartnerArrivalOffer from "@/components/partners/PartnerArrivalOffer";
import dynamic from "next/dynamic";
import Practice from "./Practice";
import SkillsSection from "./SkillsSection";
import Blog, { type HomeBlogPost } from "./Blog";
import FAQ from "./FAQ";
import { useChunkErrorHandler } from "@/hooks/useChunkErrorHandler";

const Hero = dynamic(() => import("./Hero"), { ssr: true });
const Comments = dynamic(() => import("./Comments"), { ssr: false });
const UserResponseReview = dynamic(() => import("./UserResponseReview"), {
  ssr: false,
});
const Footer = dynamic(() => import("./Footer"), { ssr: true });

function ErrorFallback() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-[#f4f7ff] text-center">
      <h1 className="text-2xl font-semibold text-red-600 mb-4">
        Failed to Load Content
      </h1>
      <p className="mb-4">
        Something went wrong while loading part of the application.
      </p>
      <button
        onClick={() => window.location.reload()}
        className="px-4 py-2 bg-blue-500 text-white rounded"
      >
        Retry
      </button>
    </div>
  );
}

export default function HomePageClient({
  blogPosts = [],
}: {
  blogPosts?: HomeBlogPost[];
}) {
  const shouldReload = useChunkErrorHandler();
  if (shouldReload) return null;
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      {/* Handoff focus ring for every link and button: 3px #759CFF, 2px offset */}
      <div className="bg-[#F4F7FF] [-webkit-tap-highlight-color:transparent] [&_section]:scroll-mt-[96px] [&_:is(a,button):focus-visible]:outline-3 [&_:is(a,button):focus-visible]:outline-solid [&_:is(a,button):focus-visible]:outline-[#759CFF] [&_:is(a,button):focus-visible]:outline-offset-2">
        <main className="pt-[var(--cpt-banner-h,0px)]">
          <Hero />
          {/* Partner Program v1: logged-out visitor with a partner link */}
          <PartnerArrivalOffer />
          <SkillsSection />
          <UserResponseReview />
          <Comments />
          <Blog posts={blogPosts} />
          <Practice />
          <FAQ />
        </main>
        <Footer />
      </div>
    </ErrorBoundary>
  );
}
